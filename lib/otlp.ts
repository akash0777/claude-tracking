import { createHash } from "node:crypto";
import type { RowDataPacket } from "mysql2";
import { NextResponse } from "next/server";
import { execute, query } from "./db";

type JsonObject = Record<string, unknown>;

type UsageRow = {
  event_key: string;
  session_id: string | null;
  event_kind: string;
  metric_name: string;
  metric_type: string | null;
  model: string | null;
  project: string | null;
  value: number;
  occurred_at: string;
  prompt_text?: string;
  prompt_id?: string | null;
  request?: RequestDetail;
};

type RequestDetail = {
  prompt_id: string | null;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_creation_tokens: number;
  cost_usd: number;
};

type PromptEventRow = {
  event_key: string;
  prompt_id: string | null;
  session_id: string | null;
  model: string | null;
  project: string | null;
  prompt_text: string;
  occurred_at: string;
};

type Device = RowDataPacket & {
  id: string;
  developer_id: string;
};

const MAX_BODY_BYTES = 1_000_000;
const MAX_RECORDS = 2_000;

const metrics = new Map<string, { eventKind: string; typeAttribute?: string }>([
  ["claude_code.token.usage", { eventKind: "token", typeAttribute: "type" }],
  ["claude_code.cost.usage", { eventKind: "cost" }],
  ["claude_code.session.count", { eventKind: "session", typeAttribute: "start_type" }],
  ["claude_code.active_time.total", { eventKind: "active_time", typeAttribute: "type" }],
  ["claude_code.lines_of_code.count", { eventKind: "lines_of_code", typeAttribute: "type" }],
  ["claude_code.commit.count", { eventKind: "commit" }],
  ["claude_code.pull_request.count", { eventKind: "pull_request" }],
]);

const events = new Map<string, string>([
  ["api_request", "request"],
  ["tool_result", "tool"],
  ["user_prompt", "prompt"],
  ["session_start", "session_start"],
  ["session_end", "session_end"],
  ["tool_decision", "tool_decision"],
]);

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function attributeValue(value: unknown): unknown {
  if (!isObject(value)) return value;
  for (const key of ["stringValue", "intValue", "doubleValue", "boolValue"]) {
    if (key in value) return value[key];
  }
  if ("value" in value) return attributeValue(value.value);
  return undefined;
}

function readAttributes(value: unknown): Record<string, unknown> {
  if (!Array.isArray(value)) return {};
  const attributes: Record<string, unknown> = {};
  for (const entry of value) {
    if (isObject(entry) && typeof entry.key === "string" && "value" in entry) {
      attributes[entry.key] = attributeValue(entry.value);
    }
  }
  return attributes;
}

function safeText(value: unknown, maxLength: number): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  return cleaned ? cleaned.slice(0, maxLength) : null;
}

function promptText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value.replace(/\u0000/g, "").slice(0, MAX_BODY_BYTES);
  return cleaned.trim() ? cleaned : null;
}

function numericValue(value: unknown): number | null {
  const number = typeof value === "number" || typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(number) && number >= 0 && number <= 1_000_000_000_000
    ? number
    : null;
}

function dateFromNanos(value: unknown): string | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  try {
    const nanos = Number(value);
    if (!Number.isFinite(nanos) || nanos <= 0) return null;
    const millis = Math.floor(nanos / 1_000_000);
    const date = new Date(millis);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  } catch {
    return null;
  }
}

function eventDate(attributes: Record<string, unknown>, nanos: unknown) {
  const timestamp = safeText(attributes["event.timestamp"], 64);
  if (timestamp) {
    const parsed = new Date(timestamp);
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString();
  }
  return dateFromNanos(nanos) ?? new Date().toISOString();
}

function eventKey(parts: unknown[]) {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

function insertPlaceholders(rowCount: number, columnCount: number) {
  let parameter = 1;
  return Array.from({ length: rowCount }, () =>
    `(${Array.from({ length: columnCount }, () => `$${parameter++}`).join(", ")})`,
  ).join(", ");
}

function makeRow(
  deviceId: string,
  sessionId: string | null,
  eventKind: string,
  metricName: string,
  metricType: string | null,
  model: string | null,
  project: string | null,
  value: number,
  occurredAt: string,
  uniqueParts: unknown[],
): UsageRow {
  return {
    event_key: eventKey([deviceId, ...uniqueParts]),
    session_id: sessionId,
    event_kind: eventKind,
    metric_name: metricName,
    metric_type: metricType,
    model,
    project,
    value,
    occurred_at: occurredAt,
  };
}

export function parseMetrics(payload: JsonObject, deviceId: string): UsageRow[] {
  const rows: UsageRow[] = [];
  const resourceMetrics = Array.isArray(payload.resourceMetrics) ? payload.resourceMetrics : [];

  for (const resourceMetric of resourceMetrics) {
    if (!isObject(resourceMetric)) continue;
    const resource = isObject(resourceMetric.resource) ? resourceMetric.resource : {};
    const resourceAttributes = readAttributes(resource.attributes);
    const scopes = Array.isArray(resourceMetric.scopeMetrics) ? resourceMetric.scopeMetrics : [];

    for (const scope of scopes) {
      if (!isObject(scope) || !Array.isArray(scope.metrics)) continue;
      for (const metric of scope.metrics) {
        if (!isObject(metric) || typeof metric.name !== "string") continue;
        const definition = metrics.get(metric.name);
        if (!definition) continue;

        const data = isObject(metric.sum)
          ? metric.sum
          : isObject(metric.gauge)
            ? metric.gauge
            : null;
        if (!data || !Array.isArray(data.dataPoints)) continue;

        for (const point of data.dataPoints) {
          if (!isObject(point)) continue;
          const value = numericValue(point.asInt ?? point.asDouble);
          if (value === null) continue;

          const attributes = { ...resourceAttributes, ...readAttributes(point.attributes) };
          const sessionId = safeText(attributes["session.id"], 200);
          const model = safeText(attributes.model, 100);
          const project = safeText(attributes["vcs.repository.name"], 120);
          const metricType = definition.typeAttribute
            ? safeText(attributes[definition.typeAttribute], 40)
            : null;
          const occurredAt = eventDate(attributes, point.timeUnixNano);

          rows.push(
            makeRow(
              deviceId,
              sessionId,
              definition.eventKind,
              metric.name,
              metricType,
              model,
              project,
              value,
              occurredAt,
              [
                "metric",
                metric.name,
                sessionId,
                model,
                project,
                metricType,
                point.startTimeUnixNano,
                point.timeUnixNano,
                value,
              ],
            ),
          );
          if (rows.length > MAX_RECORDS) return rows;
        }
      }
    }
  }
  return rows;
}

function eventName(attributes: Record<string, unknown>, body: unknown) {
  let name = safeText(attributes["event.name"], 100);
  if (!name && typeof body === "string") name = safeText(body, 100);
  if (!name) return null;
  return name.startsWith("claude_code.") ? name.slice("claude_code.".length) : name;
}

export function parseLogs(
  payload: JsonObject,
  deviceId: string,
  options: { includePromptText?: boolean } = {},
): UsageRow[] {
  const rows: UsageRow[] = [];
  const resourceLogs = Array.isArray(payload.resourceLogs) ? payload.resourceLogs : [];

  for (const resourceLog of resourceLogs) {
    if (!isObject(resourceLog)) continue;
    const resource = isObject(resourceLog.resource) ? resourceLog.resource : {};
    const resourceAttributes = readAttributes(resource.attributes);
    const scopes = Array.isArray(resourceLog.scopeLogs) ? resourceLog.scopeLogs : [];

    for (const scope of scopes) {
      if (!isObject(scope) || !Array.isArray(scope.logRecords)) continue;
      for (const record of scope.logRecords) {
        if (!isObject(record)) continue;
        const attributes = { ...resourceAttributes, ...readAttributes(record.attributes) };
        const name = eventName(attributes, attributeValue(record.body));
        const eventKind = name ? events.get(name) : undefined;
        if (!name || !eventKind) continue;

        const sessionId = safeText(attributes["session.id"], 200);
        const model = safeText(attributes.model, 100);
        const project = safeText(attributes["vcs.repository.name"], 120);
        const occurredAt = eventDate(attributes, record.timeUnixNano ?? record.observedTimeUnixNano);
        const value = 1;
        const row = makeRow(
          deviceId,
          sessionId,
          eventKind,
          `claude_code.${name}`,
          null,
          model,
          project,
          value,
          occurredAt,
          [
            "log",
            name,
            sessionId,
            model,
            project,
            safeText(attributes["event.sequence"], 32),
            safeText(attributes["request_id"], 100),
            occurredAt,
          ],
        );
        const promptId = safeText(attributes["prompt.id"], 100);
        const capturedPrompt = options.includePromptText && name === "user_prompt"
          ? promptText(attributes.prompt)
          : null;
        if (capturedPrompt) {
          rows.push({ ...row, prompt_text: capturedPrompt, prompt_id: promptId });
        } else if (name === "api_request") {
          rows.push({
            ...row,
            request: {
              prompt_id: promptId,
              input_tokens: numericValue(attributes.input_tokens) ?? 0,
              output_tokens: numericValue(attributes.output_tokens) ?? 0,
              cache_read_tokens: numericValue(attributes.cache_read_tokens) ?? 0,
              cache_creation_tokens: numericValue(attributes.cache_creation_tokens) ?? 0,
              cost_usd: numericValue(attributes.cost_usd) ?? 0,
            },
          });
        } else {
          rows.push(row);
        }
        if (rows.length > MAX_RECORDS) return rows;
      }
    }
  }
  return rows;
}

function readBearerToken(request: Request) {
  const authorization = request.headers.get("authorization");
  const match = authorization?.match(/^Bearer ([A-Za-z0-9_-]{20,128})$/);
  return match?.[1] ?? null;
}

async function readBodyWithinLimit(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) return "";

  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    totalBytes += value.byteLength;
    if (totalBytes > MAX_BODY_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }

  const body = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(body);
}

export async function authenticateDevice(request: Request) {
  const token = readBearerToken(request);
  if (!token) {
    return NextResponse.json({ error: "A valid device bearer token is required." }, { status: 401 });
  }

  const [device] = await query<Device>(
    `SELECT v.id, v.developer_id
     FROM devices v
     JOIN developers d ON d.id = v.developer_id
     WHERE v.token_hash = $1 AND v.revoked_at IS NULL AND d.active = true`,
    [createHash("sha256").update(token).digest("hex")],
  );
  if (!device) {
    return NextResponse.json({ error: "Device token is invalid or revoked." }, { status: 401 });
  }
  return device;
}

export async function receiveTelemetry(request: Request, signal: "metrics" | "logs") {
  const contentType = request.headers.get("content-type")?.split(";")[0].trim();
  if (contentType !== "application/json") {
    return NextResponse.json({ error: "OTLP JSON content type is required." }, { status: 415 });
  }

  const declaredSizeHeader = request.headers.get("content-length");
  const declaredSize = declaredSizeHeader === null ? 0 : Number(declaredSizeHeader);
  if (!Number.isFinite(declaredSize) || declaredSize < 0 || declaredSize > MAX_BODY_BYTES) {
    return NextResponse.json({ error: "Telemetry payload exceeds the size limit." }, { status: 413 });
  }

  const device = await authenticateDevice(request);
  if (device instanceof NextResponse) return device;

  const rawBody = await readBodyWithinLimit(request);
  if (rawBody === null) {
    return NextResponse.json({ error: "Telemetry payload exceeds the size limit." }, { status: 413 });
  }

  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: "Telemetry payload must be valid JSON." }, { status: 400 });
  }
  if (!isObject(payload)) {
    return NextResponse.json({ error: "Telemetry payload must be a JSON object." }, { status: 400 });
  }

  const rows = signal === "metrics"
    ? parseMetrics(payload, device.id)
    : parseLogs(payload, device.id, { includePromptText: true });
  if (rows.length > MAX_RECORDS) {
    return NextResponse.json({ error: "Telemetry batch exceeds the record limit." }, { status: 413 });
  }

  try {
    if (rows.length) {
      const usageColumns = [
        "event_key", "developer_id", "device_id", "session_id", "event_kind",
        "metric_name", "metric_type", "model", "project", "value", "occurred_at",
      ];
      const usageValues = rows.flatMap((row) => [
        row.event_key,
        device.developer_id,
        device.id,
        row.session_id,
        row.event_kind,
        row.metric_name,
        row.metric_type,
        row.model,
        row.project,
        row.value,
        row.occurred_at,
      ]);
      await execute(
        `INSERT INTO usage_events (
           ${usageColumns.join(", ")}
         ) VALUES ${insertPlaceholders(rows.length, usageColumns.length)}
         ON DUPLICATE KEY UPDATE event_key = event_key`,
        usageValues,
      );

      const promptRows: PromptEventRow[] = rows
        .filter((row): row is UsageRow & { prompt_text: string } => Boolean(row.prompt_text))
        .map(({ event_key, prompt_id, session_id, model, project, prompt_text, occurred_at }) => ({
          event_key,
          prompt_id: prompt_id ?? null,
          session_id,
          model,
          project,
          prompt_text,
          occurred_at,
        }));
      if (promptRows.length) {
        const promptColumns = [
          "event_key", "developer_id", "device_id", "session_id",
          "model", "project", "prompt_text", "occurred_at", "prompt_id",
        ];
        const promptValues = promptRows.flatMap((row) => [
          row.event_key,
          device.developer_id,
          device.id,
          row.session_id,
          row.model,
          row.project,
          row.prompt_text,
          row.occurred_at,
          row.prompt_id,
        ]);
        await execute(
          `INSERT INTO prompt_events (
             ${promptColumns.join(", ")}
           ) VALUES ${insertPlaceholders(promptRows.length, promptColumns.length)}
           ON DUPLICATE KEY UPDATE event_key = event_key`,
          promptValues,
        );
      }

      const requestRows = rows.filter((row) => row.request);
      if (requestRows.length) {
        const requestColumns = [
          "event_key", "developer_id", "device_id", "session_id", "prompt_id", "model",
          "input_tokens", "output_tokens", "cache_read_tokens", "cache_creation_tokens",
          "cost_usd", "occurred_at",
        ];
        const requestValues = requestRows.flatMap((row) => [
          row.event_key,
          device.developer_id,
          device.id,
          row.session_id,
          row.request!.prompt_id,
          row.model,
          row.request!.input_tokens,
          row.request!.output_tokens,
          row.request!.cache_read_tokens,
          row.request!.cache_creation_tokens,
          row.request!.cost_usd,
          row.occurred_at,
        ]);
        await execute(
          `INSERT INTO request_events (
             ${requestColumns.join(", ")}
           ) VALUES ${insertPlaceholders(requestRows.length, requestColumns.length)}
           ON DUPLICATE KEY UPDATE event_key = event_key`,
          requestValues,
        );
      }
    }
    await execute(
      "UPDATE devices SET last_seen_at = UTC_TIMESTAMP(3) WHERE id = $1",
      [device.id],
    );
  } catch (error) {
    console.error("Could not persist Claude Code telemetry.", error);
    return NextResponse.json({ error: "Telemetry storage is temporarily unavailable." }, { status: 503 });
  }

  return new NextResponse("{}", {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}
