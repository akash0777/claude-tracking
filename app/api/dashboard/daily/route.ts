import { NextResponse } from "next/server";
import type { RowDataPacket } from "mysql2";
import { isAdminAuthenticated } from "@/lib/auth";
import { query } from "@/lib/db";
import { parseReportFilters } from "@/lib/report-filters";

export const runtime = "nodejs";

const HEAVY_PROMPT_REQUESTS = 15;
const PROMPT_LIMIT = 300;
const VAGUE_PROMPT_CHARS = 25;

const n = (value: unknown) => {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
};

export async function GET(request: Request) {
  if (!(await isAdminAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }
  const parsed = parseReportFilters(new URL(request.url), true);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const { from, to, developerId } = parsed.filters;

  const params: string[] = [from, to];
  const developerClause = (alias: string) =>
    developerId ? `AND ${alias}.developer_id = $${params.push(developerId)}` : "";
  const range = (alias: string) =>
    `${alias}.occurred_at >= $1 AND ${alias}.occurred_at < DATE_ADD($2, INTERVAL 1 DAY)`;

  try {
    const usageWhere = `${range("e")} ${developerClause("e")}`;
    const requestWhere = `${range("r")} ${developerClause("r")}`;
    const promptWhere = `${range("p")} ${developerClause("p")}`;
    const [users, requestStats, heavy, promptStats, responseStats, prompts] = await Promise.all([
      query<RowDataPacket>(
        `SELECT d.id, d.name, d.email,
           COALESCE(SUM(CASE WHEN e.event_kind = 'prompt' THEN 1 END), 0) AS prompts,
           COALESCE(SUM(CASE WHEN e.event_kind = 'token' AND e.metric_type = 'input' THEN e.value END), 0) AS input_tokens,
           COALESCE(SUM(CASE WHEN e.event_kind = 'token' AND e.metric_type = 'output' THEN e.value END), 0) AS output_tokens,
           COALESCE(SUM(CASE WHEN e.event_kind = 'token' AND e.metric_type = 'cacheRead' THEN e.value END), 0) AS cache_read_tokens,
           COALESCE(SUM(CASE WHEN e.event_kind = 'token' AND e.metric_type = 'cacheCreation' THEN e.value END), 0) AS cache_creation_tokens,
           COALESCE(SUM(CASE WHEN e.event_kind = 'cost' THEN e.value END), 0) AS cost,
           COALESCE(SUM(CASE WHEN e.event_kind = 'active_time' THEN e.value END), 0) AS active_seconds,
           COALESCE(SUM(CASE WHEN e.event_kind = 'lines_of_code' THEN e.value END), 0) AS lines_changed,
           COALESCE(SUM(CASE WHEN e.event_kind = 'commit' THEN e.value END), 0) AS commits,
           COUNT(DISTINCT e.session_id) AS sessions
         FROM developers d JOIN usage_events e ON e.developer_id = d.id AND ${usageWhere}
         GROUP BY d.id, d.name, d.email ORDER BY cost DESC`,
        params,
      ),
      query<RowDataPacket>(
        `SELECT r.developer_id,
           COUNT(*) AS requests,
           COALESCE(SUM(r.cost_usd), 0) AS cost,
           COALESCE(SUM(CASE WHEN r.model LIKE '%opus%' THEN r.cost_usd END), 0) AS opus_cost
         FROM request_events r WHERE ${requestWhere} GROUP BY r.developer_id`,
        params,
      ),
      query<RowDataPacket>(
        `SELECT t.developer_id, COUNT(*) AS heavy_prompts FROM (
           SELECT r.developer_id FROM request_events r
           WHERE ${requestWhere} AND r.prompt_id IS NOT NULL
           GROUP BY r.developer_id, r.device_id, r.prompt_id
           HAVING COUNT(*) >= ${HEAVY_PROMPT_REQUESTS}
         ) t GROUP BY t.developer_id`,
        params,
      ),
      query<RowDataPacket>(
        `SELECT p.developer_id, COUNT(*) AS total,
           SUM(p.prompt_id IS NOT NULL AND EXISTS (
             SELECT 1 FROM request_events r WHERE r.device_id = p.device_id AND r.prompt_id = p.prompt_id)) AS linked,
           SUM(CHAR_LENGTH(p.prompt_text) < ${VAGUE_PROMPT_CHARS}) AS vague
         FROM prompt_events p WHERE ${promptWhere} GROUP BY p.developer_id`,
        params,
      ),
      query<RowDataPacket>(
        `SELECT x.developer_id, COUNT(*) AS replies
         FROM response_events x WHERE ${range("x")} ${developerClause("x")} GROUP BY x.developer_id`,
        params,
      ),
      query<RowDataPacket>(
        `SELECT p.event_key, p.developer_id, p.session_id, COALESCE(p.model, MAX(r.model)) AS model, p.project, p.occurred_at,
           LEFT(p.prompt_text, 200) AS prompt,
           COALESCE(SUM(r.cost_usd), 0) AS cost,
           COUNT(r.event_key) AS requests,
           COALESCE(SUM(r.input_tokens + r.output_tokens + r.cache_read_tokens + r.cache_creation_tokens), 0) AS tokens,
           (SELECT LEFT(x.response_text, 300) FROM response_events x
            WHERE x.device_id = p.device_id AND x.session_id = p.session_id AND x.occurred_at >= p.occurred_at
            ORDER BY x.occurred_at LIMIT 1) AS response
         FROM prompt_events p
         LEFT JOIN request_events r ON r.device_id = p.device_id AND r.prompt_id = p.prompt_id
         WHERE ${promptWhere}
         GROUP BY p.event_key
         ORDER BY p.occurred_at DESC LIMIT ${PROMPT_LIMIT}`,
        params,
      ),
    ]);

    const stats = new Map(requestStats.map((row) => [String(row.developer_id), row]));
    const heavyByDeveloper = new Map(heavy.map((row) => [String(row.developer_id), n(row.heavy_prompts)]));
    const promptsByDeveloper = new Map(promptStats.map((row) => [String(row.developer_id), row]));
    const repliesByDeveloper = new Map(responseStats.map((row) => [String(row.developer_id), n(row.replies)]));
    const developers = users.map((user) => {
      const input = n(user.input_tokens);
      const cacheRead = n(user.cache_read_tokens);
      const cacheCreation = n(user.cache_creation_tokens);
      const inputSide = input + cacheRead + cacheCreation;
      const cacheHit = inputSide ? cacheRead / inputSide : null;
      const stat = stats.get(String(user.id));
      const opusShare = stat && n(stat.cost) > 0 ? n(stat.opus_cost) / n(stat.cost) : 0;
      const heavyPrompts = heavyByDeveloper.get(String(user.id)) ?? 0;
      const flags: string[] = [];
      if (cacheHit !== null && inputSide > 50_000 && cacheHit < 0.6) {
        flags.push(`Low cache reuse (${Math.round(cacheHit * 100)}%): context is being rebuilt often.`);
      }
      if (heavyPrompts) {
        flags.push(`${heavyPrompts} prompt(s) used ${HEAVY_PROMPT_REQUESTS}+ API calls: likely loops or very broad tasks.`);
      }
      if (opusShare >= 0.7) {
        flags.push(`${Math.round(opusShare * 100)}% of cost is Opus: try Sonnet for simple tasks.`);
      }
      const ps = promptsByDeveloper.get(String(user.id));
      const promptCount = n(ps?.total);
      const tracked = promptCount ? n(ps?.linked) / promptCount : null;
      const vagueShare = promptCount ? n(ps?.vague) / promptCount : null;
      const replies = repliesByDeveloper.get(String(user.id)) ?? 0;
      const callsPerPrompt = promptCount ? n(stat?.requests) / promptCount : null;
      if (vagueShare !== null && promptCount >= 3 && vagueShare >= 0.4) {
        flags.push(`${Math.round(vagueShare * 100)}% of prompts are very short (<${VAGUE_PROMPT_CHARS} chars): add more detail to avoid retries.`);
      }
      // Setup problems make the numbers unreliable; optimization flags make usage inefficient.
      const setup: string[] = [];
      if (promptCount && tracked !== null && tracked < 0.5) setup.push("Prompts are not linked to API calls: cost per prompt is incomplete (old data or logs not sent).");
      if (promptCount && replies === 0) setup.push("No reply previews received: Stop hook is not installed on this device.");
      const status = setup.length ? "setup" : flags.length ? "attention" : "good";
      return {
        id: user.id,
        name: user.name,
        email: user.email,
        status,
        setup,
        tracked,
        vagueShare,
        callsPerPrompt,
        costPerPrompt: promptCount ? n(user.cost) / promptCount : null,
        activeMinutes: Math.round(n(user.active_seconds) / 60),
        linesChanged: n(user.lines_changed),
        commits: n(user.commits),
        prompts: n(user.prompts),
        sessions: n(user.sessions),
        tokens: input + n(user.output_tokens) + cacheRead + cacheCreation,
        cost: n(user.cost),
        cacheHit,
        flags,
      };
    });

    return NextResponse.json({
      from,
      to,
      developers,
      prompts: prompts.map((row) => ({
        eventKey: row.event_key,
        developerId: row.developer_id,
        sessionId: row.session_id,
        model: row.model,
        project: row.project,
        occurredAt: row.occurred_at,
        prompt: row.prompt,
        response: row.response,
        cost: n(row.cost),
        requests: n(row.requests),
        tokens: n(row.tokens),
      })),
      promptLimit: PROMPT_LIMIT,
    });
  } catch (error) {
    console.error("Could not build the daily report.", error);
    return NextResponse.json({ error: "Daily report is temporarily unavailable." }, { status: 503 });
  }
}
