import { NextResponse } from "next/server";
import type { RowDataPacket } from "mysql2";
import { z } from "zod";
import { isAdminAuthenticated } from "@/lib/auth";
import { query } from "@/lib/db";
import { parseReportFilters } from "@/lib/report-filters";
import { scoreUser } from "@/lib/user-score";

export const runtime = "nodejs";

const HEAVY_PROMPT_REQUESTS = 15;
const VAGUE_PROMPT_CHARS = 25;
const PROMPT_LIMIT = 100;
const n = (value: unknown) => {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
};

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await isAdminAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }
  const id = z.string().uuid().safeParse((await params).id);
  if (!id.success) return NextResponse.json({ error: "Choose a valid user." }, { status: 400 });
  const parsed = parseReportFilters(new URL(request.url), true);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const { from, to, days } = parsed.filters;

  const p = [from, to, id.data];
  const inRange = (alias: string) =>
    `${alias}.developer_id = $3 AND ${alias}.occurred_at >= $1 AND ${alias}.occurred_at < DATE_ADD($2, INTERVAL 1 DAY)`;
  const sumKind = (kind: string, type?: string) =>
    `COALESCE(SUM(CASE WHEN e.event_kind = '${kind}'${type ? ` AND e.metric_type = '${type}'` : ""} THEN e.value END), 0)`;

  try {
    const [profile, devices, totals, daily, models, projects, promptStats, replies, heavy, prompts] = await Promise.all([
      query<RowDataPacket>("SELECT id, name, email, active FROM developers WHERE id = $1", [id.data]),
      query<RowDataPacket>("SELECT name, last_seen_at, revoked_at FROM devices WHERE developer_id = $1 ORDER BY created_at", [id.data]),
      query<RowDataPacket>(
        `SELECT ${sumKind("prompt")} AS prompts, ${sumKind("token", "input")} AS input_tokens, ${sumKind("token", "output")} AS output_tokens,
           ${sumKind("token", "cacheRead")} AS cache_read, ${sumKind("token", "cacheCreation")} AS cache_creation, ${sumKind("cost")} AS cost,
           ${sumKind("active_time")} AS active_seconds, ${sumKind("lines_of_code")} AS lines_changed, ${sumKind("commit")} AS commits,
           ${sumKind("pull_request")} AS pull_requests, ${sumKind("tool")} AS tool_calls, ${sumKind("request")} AS requests,
           COUNT(DISTINCT e.session_id) AS sessions, COUNT(DISTINCT DATE(e.occurred_at)) AS active_days
         FROM usage_events e WHERE ${inRange("e")}`, p),
      query<RowDataPacket>(
        `SELECT DATE_FORMAT(e.occurred_at, '%Y-%m-%d') AS day, ${sumKind("prompt")} AS prompts, ${sumKind("cost")} AS cost,
           ${sumKind("token", "input")} + ${sumKind("token", "output")} + ${sumKind("token", "cacheRead")} + ${sumKind("token", "cacheCreation")} AS tokens,
           ${sumKind("token", "cacheRead")} AS cache_read,
           ${sumKind("token", "input")} + ${sumKind("token", "cacheRead")} + ${sumKind("token", "cacheCreation")} AS input_side
         FROM usage_events e WHERE ${inRange("e")} GROUP BY day ORDER BY day`, p),
      query<RowDataPacket>(
        `SELECT COALESCE(r.model, 'unknown') AS model_name, COUNT(*) AS calls, SUM(r.cost_usd) AS cost,
           SUM(r.input_tokens + r.output_tokens + r.cache_read_tokens + r.cache_creation_tokens) AS tokens
         FROM request_events r WHERE ${inRange("r")} GROUP BY model_name ORDER BY cost DESC`, p),
      query<RowDataPacket>(
        `SELECT COALESCE(e.project, 'unknown') AS project_name, COUNT(DISTINCT e.session_id) AS sessions,
           ${sumKind("request")} AS requests, ${sumKind("cost")} AS cost
         FROM usage_events e WHERE ${inRange("e")} GROUP BY project_name ORDER BY cost DESC LIMIT 20`, p),
      query<RowDataPacket>(
        `SELECT COUNT(*) AS total,
           SUM(pe.prompt_id IS NOT NULL AND EXISTS (SELECT 1 FROM request_events r WHERE r.device_id = pe.device_id AND r.prompt_id = pe.prompt_id)) AS linked,
           SUM(CHAR_LENGTH(pe.prompt_text) < ${VAGUE_PROMPT_CHARS}) AS vague, AVG(CHAR_LENGTH(pe.prompt_text)) AS avg_chars
         FROM prompt_events pe WHERE ${inRange("pe")}`, p),
      query<RowDataPacket>(`SELECT COUNT(*) AS replies FROM response_events x WHERE ${inRange("x")}`, p),
      query<RowDataPacket>(
        `SELECT COUNT(*) AS heavy FROM (SELECT 1 FROM request_events r WHERE ${inRange("r")} AND r.prompt_id IS NOT NULL
           GROUP BY r.device_id, r.prompt_id HAVING COUNT(*) >= ${HEAVY_PROMPT_REQUESTS}) t`, p),
      query<RowDataPacket>(
        `SELECT pe.event_key, pe.occurred_at, COALESCE(pe.model, MAX(r.model)) AS model, LEFT(pe.prompt_text, 400) AS prompt,
           COALESCE(SUM(r.cost_usd), 0) AS cost, COUNT(r.event_key) AS requests,
           COALESCE(SUM(r.input_tokens + r.output_tokens + r.cache_read_tokens + r.cache_creation_tokens), 0) AS tokens,
           (SELECT LEFT(x.response_text, 500) FROM response_events x WHERE x.device_id = pe.device_id AND x.session_id = pe.session_id
              AND x.occurred_at >= pe.occurred_at ORDER BY x.occurred_at LIMIT 1) AS response
         FROM prompt_events pe LEFT JOIN request_events r ON r.device_id = pe.device_id AND r.prompt_id = pe.prompt_id
         WHERE ${inRange("pe")} GROUP BY pe.event_key ORDER BY pe.occurred_at DESC LIMIT ${PROMPT_LIMIT}`, p),
    ]);

    if (!profile[0]) return NextResponse.json({ error: "User not found." }, { status: 404 });
    const t = totals[0] ?? {};
    const ps = promptStats[0] ?? {};
    const input = n(t.input_tokens), cacheRead = n(t.cache_read), cacheCreation = n(t.cache_creation);
    const inputSide = input + cacheRead + cacheCreation;
    const cacheHit = inputSide ? cacheRead / inputSide : null;
    const promptCount = n(ps.total);
    const modelCost = models.reduce((sum, row) => sum + n(row.cost), 0);
    const opusCost = models.filter((row) => /opus/i.test(String(row.model_name))).reduce((sum, row) => sum + n(row.cost), 0);
    const tracked = promptCount ? n(ps.linked) / promptCount : null;
    const vagueShare = promptCount ? n(ps.vague) / promptCount : null;
    const heavyPrompts = n(heavy[0]?.heavy);
    const opusShare = modelCost ? opusCost / modelCost : 0;
    const score = scoreUser({ prompts: promptCount, tracked, cacheHit, inputSide, vagueShare, heavyPrompts, opusShare, activeDays: n(t.active_days), days });

    return NextResponse.json({
      from, to, days,
      developer: { ...profile[0], active: Boolean(profile[0].active) },
      devices: devices.map((d) => ({ name: d.name, lastSeenAt: d.last_seen_at, revoked: Boolean(d.revoked_at) })),
      totals: {
        prompts: n(t.prompts), sessions: n(t.sessions), requests: n(t.requests), toolCalls: n(t.tool_calls), activeDays: n(t.active_days),
        input, output: n(t.output_tokens), cacheRead, cacheCreation, tokens: inputSide + n(t.output_tokens),
        cost: n(t.cost), activeMinutes: Math.round(n(t.active_seconds) / 60), lines: n(t.lines_changed), commits: n(t.commits), pullRequests: n(t.pull_requests),
        replies: n(replies[0]?.replies), avgPromptChars: Math.round(n(ps.avg_chars)),
      },
      metrics: {
        cacheHit, inputSide, tracked, vagueShare, heavyPrompts, opusShare,
        costPerPrompt: promptCount ? n(t.cost) / promptCount : null,
        callsPerPrompt: promptCount ? n(t.requests) / promptCount : null,
      },
      score,
      daily: daily.map((d) => ({ day: d.day, prompts: n(d.prompts), cost: n(d.cost), tokens: n(d.tokens), cacheHit: n(d.input_side) ? n(d.cache_read) / n(d.input_side) : null })),
      models: models.map((m) => ({ model: m.model_name, calls: n(m.calls), cost: n(m.cost), tokens: n(m.tokens) })),
      projects: projects.map((r) => ({ project: r.project_name, sessions: n(r.sessions), requests: n(r.requests), cost: n(r.cost) })),
      prompts: prompts.map((r) => ({ eventKey: r.event_key, occurredAt: r.occurred_at, model: r.model, prompt: r.prompt, response: r.response, cost: n(r.cost), requests: n(r.requests), tokens: n(r.tokens) })),
      promptLimit: PROMPT_LIMIT,
    });
  } catch (error) {
    console.error("Could not build the user report.", error);
    return NextResponse.json({ error: "User report is temporarily unavailable." }, { status: 503 });
  }
}
