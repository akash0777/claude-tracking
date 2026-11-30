import { NextResponse } from "next/server";
import type { RowDataPacket } from "mysql2";
import { isAdminAuthenticated } from "@/lib/auth";
import { query } from "@/lib/db";
import { parseReportFilters, type ReportFilters } from "@/lib/report-filters";

export const runtime = "nodejs";
export const maxDuration = 60;

const WINDOW_DAYS = 30;
const RESPONSE_BATCH_SIZE = 500;

type ExportRow = RowDataPacket & {
  day: string;
  developer_id: string;
  developer: string;
  email: string | null;
  models: string;
  projects: string;
  sessions: number | string;
  requests: number | string;
  prompts: number | string;
  tool_calls: number | string;
  input_tokens: number | string;
  output_tokens: number | string;
  cache_read_tokens: number | string;
  cache_creation_tokens: number | string;
  tokens: number | string;
  api_equivalent_cost: number | string;
  active_time_seconds: number | string;
  commits: number | string;
  pull_requests: number | string;
};

type ExportCursor = {
  day: string;
  developer: string;
  developer_id: string;
};

function csvCell(value: unknown) {
  const text = String(value ?? "");
  const safeText = /^[\s]*[=+\-@]/.test(text) ? `'${text}` : text;
  return `"${safeText.replaceAll('"', '""')}"`;
}

function addDays(date: string, days: number) {
  const value = new Date(`${date}T00:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

function dateWindows(from: string, to: string) {
  const windows: { from: string; to: string }[] = [];
  let end = to;
  while (end >= from) {
    const startCandidate = addDays(end, -(WINDOW_DAYS - 1));
    const start = startCandidate < from ? from : startCandidate;
    windows.push({ from: start, to: end });
    end = addDays(start, -1);
  }
  return windows;
}

function dailyQuery(
  window: { from: string; to: string },
  filters: ReportFilters,
  cursor: ExportCursor | null,
  limit: number,
) {
  const params: (string | number)[] = [window.from, window.to];
  const conditions = [
    "e.occurred_at >= $1",
    "e.occurred_at < DATE_ADD($2, INTERVAL 1 DAY)",
  ];
  const addCondition = (value: string | null, clause: (placeholder: string) => string) => {
    if (!value) return;
    params.push(value);
    conditions.push(clause(`$${params.length}`));
  };
  addCondition(filters.developerId, (placeholder) => `e.developer_id = ${placeholder}`);
  addCondition(filters.model, (placeholder) => `e.model = ${placeholder}`);
  addCondition(filters.project, (placeholder) => `e.project = ${placeholder}`);
  addCondition(filters.sessionId, (placeholder) => `e.session_id = ${placeholder}`);

  const groupedQuery = `SELECT DATE(e.occurred_at) AS day,
                       d.id AS developer_id, d.name AS developer, d.email,
                       COALESCE(GROUP_CONCAT(DISTINCT e.model ORDER BY e.model SEPARATOR ', '), 'Not reported') AS models,
                       COALESCE(GROUP_CONCAT(DISTINCT e.project ORDER BY e.project SEPARATOR ', '), 'Not reported') AS projects,
                       COUNT(DISTINCT CASE WHEN e.event_kind = 'session' THEN CONCAT(e.device_id, ':', COALESCE(e.session_id, '')) END) AS sessions,
                       COALESCE(SUM(CASE WHEN e.event_kind = 'request' THEN e.value ELSE 0 END), 0) AS requests,
                       COALESCE(SUM(CASE WHEN e.event_kind = 'prompt' THEN e.value ELSE 0 END), 0) AS prompts,
                       COALESCE(SUM(CASE WHEN e.event_kind = 'tool' THEN e.value ELSE 0 END), 0) AS tool_calls,
                       COALESCE(SUM(CASE WHEN e.event_kind = 'token' THEN e.value ELSE 0 END), 0) AS tokens,
                       COALESCE(SUM(CASE WHEN e.event_kind = 'token' AND e.metric_type = 'input' THEN e.value ELSE 0 END), 0) AS input_tokens,
                       COALESCE(SUM(CASE WHEN e.event_kind = 'token' AND e.metric_type = 'output' THEN e.value ELSE 0 END), 0) AS output_tokens,
                       COALESCE(SUM(CASE WHEN e.event_kind = 'token' AND e.metric_type = 'cacheRead' THEN e.value ELSE 0 END), 0) AS cache_read_tokens,
                       COALESCE(SUM(CASE WHEN e.event_kind = 'token' AND e.metric_type = 'cacheCreation' THEN e.value ELSE 0 END), 0) AS cache_creation_tokens,
                       COALESCE(SUM(CASE WHEN e.event_kind = 'cost' THEN e.value ELSE 0 END), 0) AS api_equivalent_cost,
                       COALESCE(SUM(CASE WHEN e.event_kind = 'active_time' THEN e.value ELSE 0 END), 0) AS active_time_seconds,
                       COALESCE(SUM(CASE WHEN e.event_kind = 'commit' THEN e.value ELSE 0 END), 0) AS commits,
                       COALESCE(SUM(CASE WHEN e.event_kind = 'pull_request' THEN e.value ELSE 0 END), 0) AS pull_requests
                FROM usage_events e
                JOIN developers d ON d.id = e.developer_id
                WHERE ${conditions.join(" AND ")}
                GROUP BY 1, d.id
  `;
  let cursorCondition = "";
  if (cursor) {
    params.push(cursor.day, cursor.developer, cursor.developer_id);
    const dayPlaceholder = `$${params.length - 2}`;
    const developerPlaceholder = `$${params.length - 1}`;
    const developerIdPlaceholder = `$${params.length}`;
    cursorCondition = `WHERE day < ${dayPlaceholder}
                       OR (day = ${dayPlaceholder} AND (
                         developer > ${developerPlaceholder}
                         OR (developer = ${developerPlaceholder} AND developer_id > ${developerIdPlaceholder})
                       ))`;
  }
  params.push(limit);
  const text = `WITH daily AS (${groupedQuery})
                SELECT * FROM daily
                ${cursorCondition}
                ORDER BY day DESC, developer, developer_id
                LIMIT $${params.length}`;
  return { text, params };
}

export async function GET(request: Request) {
  if (!(await isAdminAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const parsed = parseReportFilters(new URL(request.url), true);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }
  const { filters } = parsed;
  const windows = dateWindows(filters.from, filters.to);
  const encoder = new TextEncoder();
  const header = [
    "Date", "Developer ID", "Developer", "Email", "Models", "Projects", "Sessions",
    "Requests", "Prompts", "Tool calls", "Input tokens", "Output tokens",
    "Cache read tokens", "Cache creation tokens", "Tokens total",
    "API-equivalent cost", "Active time seconds", "Commits", "Pull requests",
  ];

  let windowIndex = 0;
  let cursor: ExportCursor | null = null;
  let advanceWindow = false;
  let headerSent = false;
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        if (!headerSent) {
          controller.enqueue(encoder.encode(`${header.map(csvCell).join(",")}\r\n`));
          headerSent = true;
          return;
        }

        let rows: ExportRow[] = [];
        while (windowIndex < windows.length) {
          if (advanceWindow) {
            windowIndex += 1;
            cursor = null;
            advanceWindow = false;
          }
          if (windowIndex >= windows.length) break;
          const statement = dailyQuery(windows[windowIndex], filters, cursor, RESPONSE_BATCH_SIZE);
          rows = await query<ExportRow>(statement.text, statement.params);
          if (cancelled) return;
          if (!rows.length) {
            windowIndex += 1;
            cursor = null;
            continue;
          }
          const last = rows[rows.length - 1];
          cursor = { day: last.day, developer: last.developer, developer_id: last.developer_id };
          advanceWindow = rows.length < RESPONSE_BATCH_SIZE;
          break;
        }
        if (!rows.length) {
          controller.close();
          return;
        }

        const lines = rows.map((row) => [
          row.day,
          row.developer_id,
          row.developer,
          row.email,
          row.models,
          row.projects,
          row.sessions,
          row.requests,
          row.prompts,
          row.tool_calls,
          row.input_tokens,
          row.output_tokens,
          row.cache_read_tokens,
          row.cache_creation_tokens,
          row.tokens,
          row.api_equivalent_cost,
          row.active_time_seconds,
          row.commits,
          row.pull_requests,
        ].map(csvCell).join(","));
        controller.enqueue(encoder.encode(`${lines.join("\r\n")}\r\n`));
      } catch (error) {
        console.error("Could not stream usage report export.", error);
        controller.error(error);
      }
    },
    cancel() {
      cancelled = true;
    },
  });

  return new NextResponse(body, {
    headers: {
      "Cache-Control": "no-store",
      "Content-Disposition": `attachment; filename="claude-tracking-usage-${filters.from}-to-${filters.to}.csv"`,
      "Content-Type": "text/csv; charset=utf-8",
    },
  });
}
