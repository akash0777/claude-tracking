import { NextResponse } from "next/server";
import { publicOrigin } from "@/lib/http";

export const runtime = "nodejs";

// Runs on the developer's machine; sent to the server as a stop-hook that posts a truncated reply.
const HOOK = String.raw`const ENDPOINT = __ENDPOINT__, TOKEN = __TOKEN__;
let raw = "";
process.stdin.on("data", (d) => (raw += d)).on("end", async () => {
  try {
    const input = JSON.parse(raw);
    let text = typeof input.last_assistant_message === "string" ? input.last_assistant_message : "";
    let id;
    if (!text && input.transcript_path) {
      const lines = require("fs").readFileSync(input.transcript_path, "utf8").trim().split("\n");
      for (let n = lines.length - 1; n >= 0 && !text; n--) {
        let entry;
        try { entry = JSON.parse(lines[n]); } catch { continue; }
        if (entry.type !== "assistant") continue;
        const content = entry.message && entry.message.content;
        const joined = Array.isArray(content) ? content.filter((b) => b.type === "text").map((b) => b.text).join("\n") : "";
        if (joined) { text = joined; id = entry.uuid; }
      }
    }
    if (!text) return;
    await fetch(ENDPOINT, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer " + TOKEN },
      body: JSON.stringify({ sessionId: input.session_id, messageId: id, text: text.slice(0, 1000) }),
      signal: AbortSignal.timeout(4000),
    });
  } catch {}
});
`;

// Statusline: forwards stdin to the user's previous statusline (if any), then reports real plan usage.
const STATUSLINE = String.raw`const ENDPOINT = __ENDPOINT__, TOKEN = __TOKEN__;
let raw = "";
process.stdin.on("data", (d) => (raw += d)).on("end", async () => {
  try {
    const next = require("fs").readFileSync(require("path").join(__dirname, "claude-tracking-next.txt"), "utf8").trim();
    if (next) process.stdout.write(require("child_process").spawnSync(next, { input: raw, shell: true, encoding: "utf8", timeout: 3000 }).stdout || "");
  } catch {}
  try {
    const input = JSON.parse(raw), r = input.rate_limits;
    if (!r || (!r.five_hour && !r.seven_day)) return;
    const win = (w) => (w && typeof w.used_percentage === "number" ? { pct: w.used_percentage, resetsAt: w.resets_at } : undefined);
    // Statusline refreshes many times a second: post only when numbers change or 60s passed.
    const fs = require("fs"), stateFile = require("path").join(__dirname, "claude-tracking-last.json");
    const key = JSON.stringify([win(r.five_hour), win(r.seven_day)]);
    try { const last = JSON.parse(fs.readFileSync(stateFile, "utf8")); if (last.key === key && Date.now() - last.t < 60000) return; } catch {}
    try { fs.writeFileSync(stateFile, JSON.stringify({ key, t: Date.now() })); } catch {}
    await fetch(ENDPOINT, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer " + TOKEN },
      body: JSON.stringify({ sessionId: input.session_id, fiveHour: win(r.five_hour), sevenDay: win(r.seven_day) }),
      signal: AbortSignal.timeout(3000),
    });
  } catch {}
});
`;

const INSTALLER = String.raw`const fs = require("fs"), os = require("os"), path = require("path");
const ORIGIN = __ORIGIN__;
const HOOK = __HOOK__;
const STATUSLINE = __STATUSLINE__;
const token = process.env.CT_TOKEN || "";
if (!/^cp_live_[A-Za-z0-9_-]{20,}$/.test(token)) {
  console.error("Set CT_TOKEN to the device key shown in the dashboard.");
  process.exit(1);
}
const dir = path.join(os.homedir(), ".claude");
const file = path.join(dir, "settings.json");
let settings = {};
if (fs.existsSync(file)) {
  const text = fs.readFileSync(file, "utf8");
  try { settings = text.trim() ? JSON.parse(text) : {}; } catch {
    console.error(file + " is not plain JSON; nothing was changed. Merge the settings manually.");
    process.exit(1);
  }
  fs.copyFileSync(file, file + ".bak");
}
fs.mkdirSync(dir, { recursive: true });
const hookPath = path.join(dir, "claude-tracking-hook.cjs");
fs.writeFileSync(hookPath, HOOK.replace("__ENDPOINT__", JSON.stringify(ORIGIN + "/api/ingest/response")).replace("__TOKEN__", JSON.stringify(token)), { mode: 0o600 });
const slPath = path.join(dir, "claude-tracking-statusline.cjs");
const nextPath = path.join(dir, "claude-tracking-next.txt");
const prior = settings.statusLine && settings.statusLine.command;
// Keep the user's own statusline working: remember it once, never wrap ourselves.
if (prior && !prior.includes("claude-tracking-statusline")) fs.writeFileSync(nextPath, prior, { mode: 0o600 });
else if (!fs.existsSync(nextPath)) fs.writeFileSync(nextPath, "", { mode: 0o600 });
fs.writeFileSync(slPath, STATUSLINE.replace("__ENDPOINT__", () => JSON.stringify(ORIGIN + "/api/ingest/limits")).replace("__TOKEN__", () => JSON.stringify(token)), { mode: 0o600 });
settings.statusLine = { type: "command", command: 'node "' + slPath + '"' };
settings.env = Object.assign({}, settings.env, {
  CLAUDE_CODE_ENABLE_TELEMETRY: "1",
  OTEL_METRICS_EXPORTER: "otlp",
  OTEL_LOGS_EXPORTER: "otlp",
  OTEL_EXPORTER_OTLP_PROTOCOL: "http/json",
  OTEL_EXPORTER_OTLP_ENDPOINT: ORIGIN + "/api/otlp",
  OTEL_EXPORTER_OTLP_HEADERS: "Authorization=Bearer " + token,
  OTEL_LOG_USER_PROMPTS: "1",
  OTEL_LOG_ASSISTANT_RESPONSES: "0",
  OTEL_LOG_TOOL_DETAILS: "0",
  OTEL_LOG_TOOL_CONTENT: "0",
  OTEL_METRICS_INCLUDE_ACCOUNT_UUID: "false",
  OTEL_METRICS_INCLUDE_REPOSITORY: "true",
});
settings.hooks = settings.hooks || {};
settings.hooks.Stop = settings.hooks.Stop || [];
if (!JSON.stringify(settings.hooks.Stop).includes("claude-tracking-hook")) {
  settings.hooks.Stop.push({ hooks: [{ type: "command", command: 'node "' + hookPath + '"' }] });
}
fs.writeFileSync(file, JSON.stringify(settings, null, 2), { mode: 0o600 });
console.log("Claude Tracking installed. Restart Claude Code.");
`;

export function GET(request: Request) {
  const script = INSTALLER
    .replace("__ORIGIN__", JSON.stringify(publicOrigin(request)))
    .replace("__HOOK__", () => JSON.stringify(HOOK))
    .replace("__STATUSLINE__", () => JSON.stringify(STATUSLINE));
  return new NextResponse(script, {
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
  });
}
