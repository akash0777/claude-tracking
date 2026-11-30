import assert from "node:assert/strict";
import test from "node:test";
import { parseReportFilters } from "../lib/report-filters";

test("parses bounded date, developer, model, project, and session filters", () => {
  const url = new URL(
    "https://codepulse.test/api/dashboard?from=2026-03-01&to=2026-03-10&developerId=123e4567-e89b-12d3-a456-426614174000&model=sonnet&project=repo&sessionId=session-1",
  );
  const result = parseReportFilters(url, true);

  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.deepEqual(result.filters, {
    from: "2026-03-01",
    to: "2026-03-10",
    days: 10,
    developerId: "123e4567-e89b-12d3-a456-426614174000",
    model: "sonnet",
    project: "repo",
    sessionId: "session-1",
  });
});

test("requires both custom dates and caps the date range", () => {
  assert.equal(parseReportFilters(new URL("https://codepulse.test/api?from=2026-03-01"), true).ok, false);
  assert.equal(
    parseReportFilters(new URL("https://codepulse.test/api?from=2025-01-01&to=2026-03-10"), true).ok,
    false,
  );
  assert.equal(
    parseReportFilters(new URL("https://codepulse.test/api?from=2026-03-10&to=2026-03-01"), true).ok,
    false,
  );
});

test("rejects malformed or oversized filter values", () => {
  assert.equal(
    parseReportFilters(new URL("https://codepulse.test/api?developerId=not-a-uuid")).ok,
    false,
  );
  assert.equal(
    parseReportFilters(new URL(`https://codepulse.test/api?sessionId=${"s".repeat(201)}`)).ok,
    false,
  );
});
