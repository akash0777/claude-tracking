import assert from "node:assert/strict";
import test from "node:test";
import { compileSql } from "../lib/db";

test("compileSql reorders indexed placeholders for MySQL", () => {
  const timestamp = "2026-11-28T10:15:30.000Z";
  const statement = compileSql(
    "SELECT * FROM events WHERE occurred_at >= $2 AND occurred_at < $2 AND id = $1",
    ["event-id", timestamp],
  );

  assert.equal(
    statement.sql,
    "SELECT * FROM events WHERE occurred_at >= ? AND occurred_at < ? AND id = ?",
  );
  assert.deepEqual(statement.values, [
    new Date(timestamp),
    new Date(timestamp),
    "event-id",
  ]);
});

test("compileSql rejects placeholders without supplied values", () => {
  assert.throws(
    () => compileSql("SELECT $2", ["only-one"]),
    /SQL placeholder \$2 has no matching parameter/,
  );
});
