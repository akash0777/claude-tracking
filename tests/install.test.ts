import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { GET } from "../app/api/install/route";

test("install script merges settings, writes the hook, and is idempotent", async () => {
  const script = await GET(new Request("http://192.168.1.5:3000/api/install")).text();
  const home = mkdtempSync(join(tmpdir(), "ct-install-"));
  const env = { ...process.env, HOME: home, USERPROFILE: home, CT_TOKEN: `cp_live_${"a".repeat(30)}` };
  for (let run = 0; run < 2; run++) {
    const result = spawnSync(process.execPath, ["-"], { input: script, env });
    assert.equal(result.status, 0, result.stderr.toString());
  }
  const settings = JSON.parse(readFileSync(join(home, ".claude", "settings.json"), "utf8"));
  assert.equal(settings.env.OTEL_EXPORTER_OTLP_ENDPOINT, "http://192.168.1.5:3000/api/otlp");
  assert.equal(settings.hooks.Stop.length, 1);
  assert.match(settings.statusLine.command, /claude-tracking-statusline/);
  const statusline = join(home, ".claude", "claude-tracking-statusline.cjs");
  assert.match(readFileSync(statusline, "utf8"), /192\.168\.1\.5:3000\/api\/ingest\/limits/);
  assert.equal(spawnSync(process.execPath, ["--check", statusline]).status, 0);
  const hook = readFileSync(join(home, ".claude", "claude-tracking-hook.cjs"), "utf8");
  assert.match(hook, /http:\/\/192\.168\.1\.5:3000\/api\/ingest\/response/);
  assert.equal(spawnSync(process.execPath, ["--check", join(home, ".claude", "claude-tracking-hook.cjs")]).status, 0);
});

test("install script refuses a missing or malformed token", async () => {
  const script = await GET(new Request("http://localhost/api/install")).text();
  const result = spawnSync(process.execPath, ["-"], { input: script, env: { ...process.env, CT_TOKEN: "nope" } });
  assert.equal(result.status, 1);
});

test("statusline keeps the user's previous statusline and survives re-install", async () => {
  const script = await GET(new Request("http://localhost:3000/api/install")).text();
  const home = mkdtempSync(join(tmpdir(), "ct-install-"));
  mkdirSync(join(home, ".claude"));
  const prior = `node -e "process.stdout.write('PRIOR')"`;
  writeFileSync(join(home, ".claude", "settings.json"), JSON.stringify({ statusLine: { type: "command", command: prior } }));
  const env = { ...process.env, HOME: home, USERPROFILE: home, CT_TOKEN: `cp_live_${"a".repeat(30)}` };
  for (let run = 0; run < 2; run++) assert.equal(spawnSync(process.execPath, ["-"], { input: script, env }).status, 0);
  const out = spawnSync(process.execPath, [join(home, ".claude", "claude-tracking-statusline.cjs")], { input: JSON.stringify({ session_id: "s" }) });
  assert.equal(out.stdout.toString(), "PRIOR");
});
