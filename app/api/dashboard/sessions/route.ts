import { NextResponse } from "next/server";
import type { RowDataPacket } from "mysql2";
import { isAdminAuthenticated } from "@/lib/auth";
import { query } from "@/lib/db";
import { parseReportFilters } from "@/lib/report-filters";

export const runtime = "nodejs";

const SESSION_LIMIT = 200;
const n = (value: unknown) => {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
};

// Per-session tokens come from request_events (one row per API call), so nothing is double counted.
export async function GET(request: Request) {
  if (!(await isAdminAuthenticated())) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  const parsed = parseReportFilters(new URL(request.url), true);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const { from, to, developerId } = parsed.filters;

  const params: string[] = [from, to];
  const developerClause = developerId ? `AND r.developer_id = $${params.push(developerId)}` : "";
  try {
    const sessions = await query<RowDataPacket>(
      `SELECT r.session_id, d.id AS developer_id, d.name AS developer_name, v.name AS device_name,
         MIN(r.occurred_at) AS started_at, MAX(r.occurred_at) AS ended_at, COUNT(*) AS requests,
         COUNT(DISTINCT r.prompt_id) AS prompts, MAX(r.model) AS model,
         SUM(r.input_tokens) AS input_tokens, SUM(r.output_tokens) AS output_tokens,
         SUM(r.cache_read_tokens) AS cache_read, SUM(r.cache_creation_tokens) AS cache_creation,
         SUM(r.cost_usd) AS cost
       FROM request_events r
       JOIN developers d ON d.id = r.developer_id
       JOIN devices v ON v.id = r.device_id
       WHERE r.session_id IS NOT NULL AND r.occurred_at >= $1 AND r.occurred_at < DATE_ADD($2, INTERVAL 1 DAY) ${developerClause}
       GROUP BY r.session_id, d.id, d.name, v.id, v.name
       ORDER BY cost DESC LIMIT ${SESSION_LIMIT}`,
      params,
    );
    return NextResponse.json({
      from, to, limit: SESSION_LIMIT,
      sessions: sessions.map((s) => {
        const input = n(s.input_tokens), output = n(s.output_tokens), cacheRead = n(s.cache_read), cacheCreation = n(s.cache_creation);
        return {
          sessionId: s.session_id, developerId: s.developer_id, developer: s.developer_name, device: s.device_name,
          startedAt: s.started_at, endedAt: s.ended_at, requests: n(s.requests), prompts: n(s.prompts), model: s.model,
          input, output, cacheRead, cacheCreation, tokens: input + output + cacheRead + cacheCreation, cost: n(s.cost),
        };
      }),
    });
  } catch (error) {
    console.error("Could not build the sessions report.", error);
    return NextResponse.json({ error: "Sessions report is temporarily unavailable." }, { status: 503 });
  }
}
