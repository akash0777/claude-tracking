import assert from "node:assert/strict";
import test from "node:test";
import { readJsonBody } from "../lib/http";

test("parses bounded JSON requests", async () => {
  const request = new Request("https://example.test/api", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ enabled: true }),
  });

  assert.deepEqual(await readJsonBody(request), { ok: true, value: { enabled: true } });
});

test("rejects oversized JSON before parsing it", async () => {
  const request = new Request("https://example.test/api", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "content-length": "100",
    },
    body: "{}",
  });

  assert.deepEqual(await readJsonBody(request, 32), {
    ok: false,
    status: 413,
    error: "Request body is too large.",
  });
});

test("rejects non-JSON and malformed bodies", async () => {
  const wrongContentType = new Request("https://example.test/api", {
    method: "POST",
    headers: { "content-type": "text/plain" },
    body: "{}",
  });
  const malformed = new Request("https://example.test/api", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{",
  });

  assert.deepEqual(await readJsonBody(wrongContentType), {
    ok: false,
    status: 415,
    error: "JSON content type is required.",
  });
  assert.deepEqual(await readJsonBody(malformed), {
    ok: false,
    status: 400,
    error: "Request body must be valid JSON.",
  });
});
