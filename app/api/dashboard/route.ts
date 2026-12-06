import { NextResponse } from "next/server";
import { isAdminAuthenticated } from "@/lib/auth";
import { query } from "@/lib/db";
import { parseReportFilters } from "@/lib/report-filters";

export const runtime = "nodejs";

function number(value: unknown) {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

export async function GET(request: Request) {
  if (!(await isAdminAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const url = new URL(request.url);
  const parsedFilters = parseReportFilters(url);
  if (!parsedFilters.ok) {
    return NextResponse.json({ error: parsedFilters.error }, { status: 400 });
  }
  const { from, to, days, developerId, model, project, sessionId } = parsedFilters.filters;
  const baseParams: (string | number)[] = [from, to];
  const baseDeveloperPlaceholder = developerId ? `$${baseParams.push(developerId)}` : null;
  const params = [...baseParams];
  const modelPlaceholder = model ? `$${params.push(model)}` : null;
  const projectPlaceholder = project ? `$${params.push(project)}` : null;
  const sessionPlaceholder = sessionId ? `$${params.push(sessionId)}` : null;
  const rangeFilter = (alias: string) =>
    `${alias}.occurred_at >= $1 AND ${alias}.occurred_at < DATE_ADD($2, INTERVAL 1 DAY)`;
  const baseFilter = (alias: string) => [
    rangeFilter(alias),
    developerId ? `${alias}.developer_id = ${baseDeveloperPlaceholder}` : "",
  ].filter(Boolean).join(" AND ");
  const usageFilter = (alias: string) => [
    rangeFilter(alias),
    developerId ? `${alias}.developer_id = ${baseDeveloperPlaceholder}` : "",
    // Session/commit/PR/time/lines rows carry no model, so the model filter must not hide them.
    model ? `(${alias}.model = ${modelPlaceholder} OR ${alias}.event_kind IN ('session','commit','pull_request','active_time','lines_of_code'))` : "",
    project ? `${alias}.project = ${projectPlaceholder}` : "",
    sessionId ? `${alias}.session_id = ${sessionPlaceholder}` : "",
  ].filter(Boolean).join(" AND ");

  try {
    const [
      summary,
      developers,
      trend,
      models,
      projects,
      sessions,
      daily,
      developerModels,
      modelOptions,
      projectOptions,
    ] = await Promise.all([
      query(
        `SELECT
           (SELECT count(DISTINCT e.developer_id) FROM usage_events e
             WHERE ${usageFilter("e")}) AS developers,
           (SELECT count(DISTINCT e.developer_id) FROM usage_events e
             WHERE ${usageFilter("e")}
               AND e.occurred_at >= UTC_DATE()) AS active_today,
           (SELECT COUNT(DISTINCT CONCAT(e.device_id, ':', COALESCE(e.session_id, ''))) FROM usage_events e
             WHERE e.event_kind = 'session' AND ${usageFilter("e")}) AS sessions,
           (SELECT COALESCE(sum(e.value), 0) FROM usage_events e
             WHERE e.event_kind = 'request' AND ${usageFilter("e")}) AS requests,
           (SELECT COALESCE(sum(e.value), 0) FROM usage_events e
             WHERE e.event_kind = 'prompt' AND ${usageFilter("e")}) AS prompts,
           (SELECT COALESCE(sum(e.value), 0) FROM usage_events e
             WHERE e.event_kind = 'token' AND ${usageFilter("e")}) AS tokens,
           (SELECT COALESCE(sum(e.value), 0) FROM usage_events e
             WHERE e.event_kind = 'cost' AND ${usageFilter("e")}) AS api_equivalent_cost,
           (SELECT COALESCE(sum(e.value), 0) FROM usage_events e
             WHERE e.event_kind = 'active_time' AND ${usageFilter("e")}) AS active_time_seconds,
           (SELECT COALESCE(sum(e.value), 0) FROM usage_events e
             WHERE e.event_kind = 'commit' AND ${usageFilter("e")}) AS commits,
           (SELECT COALESCE(sum(e.value), 0) FROM usage_events e
             WHERE e.event_kind = 'pull_request' AND ${usageFilter("e")}) AS pull_requests`,
        params,
      ),
      query(
        `SELECT d.id, d.name, d.email, d.active,
                COUNT(DISTINCT CASE WHEN e.event_kind = 'session' THEN CONCAT(e.device_id, ':', COALESCE(e.session_id, '')) END) AS sessions,
                COALESCE(SUM(CASE WHEN e.event_kind = 'request' THEN e.value ELSE 0 END), 0) AS requests,
                COALESCE(SUM(CASE WHEN e.event_kind = 'token' THEN e.value ELSE 0 END), 0) AS tokens,
                COALESCE(SUM(CASE WHEN e.event_kind = 'cost' THEN e.value ELSE 0 END), 0) AS api_equivalent_cost,
                COALESCE(SUM(CASE WHEN e.event_kind = 'prompt' THEN e.value ELSE 0 END), 0) AS prompts,
                COALESCE(SUM(CASE WHEN e.event_kind = 'token' AND e.metric_type = 'input' THEN e.value ELSE 0 END), 0) AS input_tokens,
                COALESCE(SUM(CASE WHEN e.event_kind = 'token' AND e.metric_type = 'output' THEN e.value ELSE 0 END), 0) AS output_tokens,
                COALESCE(SUM(CASE WHEN e.event_kind = 'token' AND e.metric_type = 'cacheRead' THEN e.value ELSE 0 END), 0) AS cache_read_tokens,
                COALESCE(SUM(CASE WHEN e.event_kind = 'token' AND e.metric_type = 'cacheCreation' THEN e.value ELSE 0 END), 0) AS cache_creation_tokens,
                COALESCE(SUM(CASE WHEN e.event_kind = 'active_time' THEN e.value ELSE 0 END), 0) AS active_time_seconds,
                COALESCE(SUM(CASE WHEN e.event_kind = 'commit' THEN e.value ELSE 0 END), 0) AS commits,
                COALESCE(SUM(CASE WHEN e.event_kind = 'pull_request' THEN e.value ELSE 0 END), 0) AS pull_requests,
                max(e.occurred_at) AS last_active
         FROM developers d
         LEFT JOIN usage_events e
           ON e.developer_id = d.id
          AND ${usageFilter("e")}
         ${developerId ? "WHERE d.id = $3" : ""}
         GROUP BY d.id
         ORDER BY tokens DESC, d.name`,
        params,
      ),
      query(
        `SELECT DATE(occurred_at) AS day,
                COALESCE(SUM(CASE WHEN event_kind = 'token' THEN value ELSE 0 END), 0) AS tokens,
                COALESCE(SUM(CASE WHEN event_kind = 'cost' THEN value ELSE 0 END), 0) AS api_equivalent_cost,
                COALESCE(SUM(CASE WHEN event_kind = 'request' THEN value ELSE 0 END), 0) AS requests,
                COALESCE(SUM(CASE WHEN event_kind = 'prompt' THEN value ELSE 0 END), 0) AS prompts
         FROM usage_events e
         WHERE ${usageFilter("e")}
         GROUP BY 1
         ORDER BY 1`,
        params,
      ),
      query(
        `SELECT model, sum(value) AS tokens
         FROM usage_events e
         WHERE event_kind = 'token' AND model IS NOT NULL
           AND ${usageFilter("e")}
         GROUP BY model
         ORDER BY tokens DESC`,
        params,
      ),
      query(
        `SELECT project,
                count(DISTINCT developer_id) AS developers,
                COUNT(DISTINCT CASE WHEN event_kind = 'session' THEN CONCAT(device_id, ':', COALESCE(session_id, '')) END) AS sessions,
                COALESCE(SUM(CASE WHEN event_kind = 'token' THEN value ELSE 0 END), 0) AS tokens,
                COALESCE(SUM(CASE WHEN event_kind = 'request' THEN value ELSE 0 END), 0) AS requests,
                max(occurred_at) AS last_active
         FROM usage_events e
         WHERE project IS NOT NULL
           AND ${usageFilter("e")}
         GROUP BY project
         ORDER BY tokens DESC`,
        params,
      ),
      query(
        `SELECT e.developer_id, d.name AS developer, e.session_id,
                min(e.occurred_at) AS first_seen, max(e.occurred_at) AS last_seen,
                max(e.project) AS project, max(e.model) AS model,
                COALESCE(SUM(CASE WHEN e.event_kind = 'token' THEN e.value ELSE 0 END), 0) AS tokens,
                COALESCE(SUM(CASE WHEN e.event_kind = 'token' AND e.metric_type = 'input' THEN e.value ELSE 0 END), 0) AS input_tokens,
                COALESCE(SUM(CASE WHEN e.event_kind = 'token' AND e.metric_type = 'output' THEN e.value ELSE 0 END), 0) AS output_tokens,
                COALESCE(SUM(CASE WHEN e.event_kind = 'request' THEN e.value ELSE 0 END), 0) AS requests,
                COALESCE(SUM(CASE WHEN e.event_kind = 'tool' THEN e.value ELSE 0 END), 0) AS tool_calls,
                COALESCE(SUM(CASE WHEN e.event_kind = 'prompt' THEN e.value ELSE 0 END), 0) AS prompts
         FROM usage_events e
         JOIN developers d ON d.id = e.developer_id
         WHERE e.session_id IS NOT NULL
           AND ${usageFilter("e")}
         GROUP BY e.developer_id, d.name, e.device_id, e.session_id
         ORDER BY last_seen DESC
         LIMIT 25`,
        params,
      ),
      query(
        `SELECT DATE(e.occurred_at) AS day,
                d.id AS developer_id, d.name AS developer, d.email,
                COALESCE(GROUP_CONCAT(DISTINCT e.model ORDER BY e.model SEPARATOR ', '), 'Not reported') AS models,
                COALESCE(GROUP_CONCAT(DISTINCT e.project ORDER BY e.project SEPARATOR ', '), 'Not reported') AS projects,
                COUNT(DISTINCT CASE WHEN e.event_kind = 'session' THEN CONCAT(e.device_id, ':', COALESCE(e.session_id, '')) END) AS sessions,
                COALESCE(SUM(CASE WHEN e.event_kind = 'request' THEN e.value ELSE 0 END), 0) AS requests,
                COALESCE(SUM(CASE WHEN e.event_kind = 'prompt' THEN e.value ELSE 0 END), 0) AS prompts,
                COALESCE(SUM(CASE WHEN e.event_kind = 'tool' THEN e.value ELSE 0 END), 0) AS tool_calls,
                COALESCE(SUM(CASE WHEN e.event_kind = 'token' THEN e.value ELSE 0 END), 0) AS tokens,
                COALESCE(SUM(CASE WHEN e.event_kind = 'token' AND e.metric_type = 'input' THEN e.value ELSE 0 END), 0) AS input_tokens,
                COALESCE(SUM(CASE WHEN e.event_kind = 'token' AND e.metric_type = 'output' THEN e.value ELSE 0 END), 0) AS output_tokens,
                COALESCE(SUM(CASE WHEN e.event_kind = 'token' AND e.metric_type = 'cacheRead' THEN e.value ELSE 0 END), 0) AS cache_read_tokens,
                COALESCE(SUM(CASE WHEN e.event_kind = 'token' AND e.metric_type = 'cacheCreation' THEN e.value ELSE 0 END), 0) AS cache_creation_tokens,
                COALESCE(SUM(CASE WHEN e.event_kind = 'cost' THEN e.value ELSE 0 END), 0) AS api_equivalent_cost,
                COALESCE(SUM(CASE WHEN e.event_kind = 'active_time' THEN e.value ELSE 0 END), 0) AS active_time_seconds,
                COALESCE(SUM(CASE WHEN e.event_kind = 'commit' THEN e.value ELSE 0 END), 0) AS commits,
                COALESCE(SUM(CASE WHEN e.event_kind = 'pull_request' THEN e.value ELSE 0 END), 0) AS pull_requests
         FROM usage_events e
         JOIN developers d ON d.id = e.developer_id
         WHERE ${usageFilter("e")}
         GROUP BY 1, d.id
         ORDER BY day DESC, developer`,
        params,
      ),
      query(
        `SELECT d.id AS developer_id, d.name AS developer, d.email,
                COALESCE(e.model, 'Not reported') AS model,
                COALESCE(SUM(CASE WHEN e.event_kind = 'token' THEN e.value ELSE 0 END), 0) AS tokens,
                COALESCE(SUM(CASE WHEN e.event_kind = 'cost' THEN e.value ELSE 0 END), 0) AS api_equivalent_cost,
                COALESCE(SUM(CASE WHEN e.event_kind = 'request' THEN e.value ELSE 0 END), 0) AS requests,
                COALESCE(SUM(CASE WHEN e.event_kind = 'prompt' THEN e.value ELSE 0 END), 0) AS prompts
         FROM usage_events e
         JOIN developers d ON d.id = e.developer_id
         WHERE ${usageFilter("e")}
         GROUP BY d.id, e.model
         ORDER BY d.name, tokens DESC`,
        params,
      ),
      query(
        `SELECT DISTINCT model
         FROM usage_events e
         WHERE ${baseFilter("e")} AND model IS NOT NULL
         ORDER BY model`,
        baseParams,
      ),
      query(
        `SELECT DISTINCT project
         FROM usage_events e
         WHERE ${baseFilter("e")} AND project IS NOT NULL
         ORDER BY project`,
        baseParams,
      ),
    ]);

    const totals = summary[0] ?? {};
    return NextResponse.json({
      days,
      from,
      to,
      summary: {
        developers: number(totals.developers),
        activeToday: number(totals.active_today),
        sessions: number(totals.sessions),
        requests: number(totals.requests),
        prompts: number(totals.prompts),
        tokens: number(totals.tokens),
        apiEquivalentCost: number(totals.api_equivalent_cost),
        activeTimeSeconds: number(totals.active_time_seconds),
        commits: number(totals.commits),
        pullRequests: number(totals.pull_requests),
      },
      developers: developers.map((developer) => ({
        ...developer,
        active: Boolean(developer.active),
        sessions: number(developer.sessions),
        requests: number(developer.requests),
        tokens: number(developer.tokens),
        api_equivalent_cost: number(developer.api_equivalent_cost),
        prompts: number(developer.prompts),
        input_tokens: number(developer.input_tokens),
        output_tokens: number(developer.output_tokens),
        cache_read_tokens: number(developer.cache_read_tokens),
        cache_creation_tokens: number(developer.cache_creation_tokens),
        active_time_seconds: number(developer.active_time_seconds),
        commits: number(developer.commits),
        pull_requests: number(developer.pull_requests),
      })),
      trend: trend.map((point) => ({
        ...point,
        tokens: number(point.tokens),
        api_equivalent_cost: number(point.api_equivalent_cost),
        requests: number(point.requests),
        prompts: number(point.prompts),
      })),
      models: models.map((model) => ({ ...model, tokens: number(model.tokens) })),
      modelOptions: modelOptions.map((option) => option.model),
      projectOptions: projectOptions.map((option) => option.project),
      developerModels: developerModels.map((row) => ({
        ...row,
        tokens: number(row.tokens),
        api_equivalent_cost: number(row.api_equivalent_cost),
        requests: number(row.requests),
        prompts: number(row.prompts),
      })),
      projects: projects.map((project) => ({
        ...project,
        developers: number(project.developers),
        sessions: number(project.sessions),
        tokens: number(project.tokens),
        requests: number(project.requests),
      })),
      sessions: sessions.map((session) => ({
        ...session,
        tokens: number(session.tokens),
        input_tokens: number(session.input_tokens),
        output_tokens: number(session.output_tokens),
        requests: number(session.requests),
        tool_calls: number(session.tool_calls),
        prompts: number(session.prompts),
      })),
      daily: daily.map((row) => ({
        ...row,
        sessions: number(row.sessions),
        requests: number(row.requests),
        prompts: number(row.prompts),
        tool_calls: number(row.tool_calls),
        tokens: number(row.tokens),
        input_tokens: number(row.input_tokens),
        output_tokens: number(row.output_tokens),
        cache_read_tokens: number(row.cache_read_tokens),
        cache_creation_tokens: number(row.cache_creation_tokens),
        api_equivalent_cost: number(row.api_equivalent_cost),
        active_time_seconds: number(row.active_time_seconds),
        commits: number(row.commits),
        pull_requests: number(row.pull_requests),
      })),
    });
  } catch (error) {
    console.error("Could not load dashboard analytics.", error);
    return NextResponse.json({ error: "Dashboard data is temporarily unavailable." }, { status: 503 });
  }
}
