import assert from "node:assert/strict";
import test from "node:test";
import { scoreUser } from "../lib/user-score";

const base = { prompts: 10, tracked: 1, cacheHit: 0.9, inputSide: 100_000, vagueShare: 0, heavyPrompts: 0, opusShare: 0, activeDays: 7, days: 7 };

test("perfect usage scores 100", () => assert.equal(scoreUser(base).score, 100));

test("skipped factors are excluded, not penalized", () => {
  const result = scoreUser({ ...base, inputSide: 1000, days: 1 });
  assert.equal(result.score, 100);
  assert.equal(result.parts.filter((p) => p.points === null).length, 2);
});

test("poor usage scores low", () => {
  const result = scoreUser({ ...base, tracked: 0.2, cacheHit: 0.4, vagueShare: 0.6, heavyPrompts: 5, opusShare: 1, activeDays: 1 });
  assert.ok(result.score !== null && result.score < 40);
});

test("no data gives null score and low confidence", () => {
  const result = scoreUser({ ...base, prompts: 0, tracked: null, cacheHit: null, inputSide: 0, vagueShare: null, days: 1 });
  assert.equal(result.score, null);
  assert.equal(result.lowConfidence, true);
});
