import assert from "node:assert/strict";
import test from "node:test";
import { parseLogs, parseMetrics } from "../lib/otlp";

const resourceAttributes = [
  { key: "user.email", value: { stringValue: "junior@example.com" } },
  { key: "vcs.repository.name", value: { stringValue: "internal-tools" } },
];

test("keeps allowlisted metric values and drops account identity attributes", () => {
  const rows = parseMetrics(
    {
      resourceMetrics: [{
        resource: { attributes: resourceAttributes },
        scopeMetrics: [{
          metrics: [{
            name: "claude_code.token.usage",
            sum: {
              dataPoints: [{
                asInt: "128",
                startTimeUnixNano: "1760000000000000000",
                timeUnixNano: "1760000005000000000",
                attributes: [
                  { key: "session.id", value: { stringValue: "session-1" } },
                  { key: "model", value: { stringValue: "claude-sonnet-4-5" } },
                  { key: "type", value: { stringValue: "input" } },
                ],
              }],
            },
          }, {
            name: "claude_code.unrecognized.metric",
            sum: { dataPoints: [{ asInt: "1", attributes: [] }] },
          }],
        }],
      }],
    },
    "device-1",
  );

  assert.equal(rows.length, 1);
  assert.equal(rows[0].event_kind, "token");
  assert.equal(rows[0].metric_type, "input");
  assert.equal(rows[0].model, "claude-sonnet-4-5");
  assert.equal(rows[0].project, "internal-tools");
  assert.equal(rows[0].value, 128);
  assert.equal(JSON.stringify(rows).includes("junior@example.com"), false);
});

test("counts prompt events without retaining prompt or response content", () => {
  const payload = {
    resourceLogs: [{
      resource: { attributes: resourceAttributes },
      scopeLogs: [{
        logRecords: [{
          timeUnixNano: "1760000005000000000",
          body: { stringValue: "claude_code.user_prompt" },
          attributes: [
            { key: "event.name", value: { stringValue: "user_prompt" } },
            { key: "event.sequence", value: { intValue: "12" } },
            { key: "session.id", value: { stringValue: "session-1" } },
            { key: "prompt", value: { stringValue: "keep this prompt\nwith formatting" } },
            { key: "response", value: { stringValue: "do not store this response" } },
          ],
        }, {
          timeUnixNano: "1760000006000000000",
          attributes: [
            { key: "event.name", value: { stringValue: "assistant_response" } },
            { key: "response", value: { stringValue: "sensitive response text" } },
          ],
        }],
      }],
    }],
  };
  const rows = parseLogs(payload, "device-1");

  assert.equal(rows.length, 1);
  assert.equal(rows[0].event_kind, "prompt");
  assert.equal(rows[0].value, 1);
  assert.equal(JSON.stringify(rows).includes("keep this prompt"), false);
  assert.equal(JSON.stringify(rows).includes("sensitive response text"), false);

  const capturedRows = parseLogs(payload, "device-1", { includePromptText: true });
  assert.equal(capturedRows[0].prompt_text, "keep this prompt\nwith formatting");
  assert.equal(JSON.stringify(capturedRows).includes("do not store this response"), false);
});

test("ignores malformed and negative token measurements", () => {
  const rows = parseMetrics(
    {
      resourceMetrics: [{
        scopeMetrics: [{
          metrics: [{
            name: "claude_code.token.usage",
            sum: {
              dataPoints: [
                { asInt: "-1", attributes: [] },
                { asInt: "not-a-number", attributes: [] },
              ],
            },
          }],
        }],
      }],
    },
    "device-1",
  );
  assert.deepEqual(rows, []);
});

test("captures prompt.id and per-request tokens and cost from api_request events", () => {
  const attr = (key: string, value: string | number) => ({
    key,
    value: typeof value === "number" ? { intValue: String(value) } : { stringValue: value },
  });
  const payload = {
    resourceLogs: [{
      scopeLogs: [{
        logRecords: [{
          timeUnixNano: "1760000005000000000",
          attributes: [
            attr("event.name", "api_request"), attr("session.id", "s1"), attr("prompt.id", "p1"),
            attr("model", "claude-opus-5-5"), attr("input_tokens", 10), attr("output_tokens", 20),
            attr("cache_read_tokens", 30), attr("cache_creation_tokens", 40), attr("cost_usd", "0.5"),
          ],
        }, {
          timeUnixNano: "1760000006000000000",
          attributes: [attr("event.name", "user_prompt"), attr("session.id", "s1"), attr("prompt.id", "p1"), attr("prompt", "hi")],
        }],
      }],
    }],
  };
  const [request, prompt] = parseLogs(payload, "device-1", { includePromptText: true });
  assert.deepEqual(request.request, {
    prompt_id: "p1", input_tokens: 10, output_tokens: 20,
    cache_read_tokens: 30, cache_creation_tokens: 40, cost_usd: 0.5,
  });
  assert.equal(prompt.prompt_id, "p1");
});
