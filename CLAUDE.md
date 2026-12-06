@AGENTS.md

# Claude Tracking (package: ai-developer-usage-monitor)

Next.js 16 (App Router, React 19) + MySQL 8 dashboard. Receives Claude Code's native OpenTelemetry (OTLP `http/json`) metrics/logs, attributes them to enrolled developer devices, shows team/user/device/report views and CSV exports. Admin-only UI; no mock data fallback.

## Commands
- `npm run dev` — `scripts/dev.mjs`, uses `.next-dev` dist dir (`NEXT_DIST_DIR`)
- `npm run db:migrate` — `scripts/migrate.mjs`, runs `migrations/NNN_*.sql` in order (splits on `;`, so no `;` inside statements/strings)
- `npm test` — `tsx --test tests/*.test.ts` (db, http, otlp, report-filters only; no auth/route/CSV tests)
- `npm run lint`, `npm run build`
- Env: see `.env.example` (`DATABASE_URL`, `ADMIN_EMAIL`, `ADMIN_PASSWORD` >=16 chars, `AUTH_SECRET` >=32, `CRON_SECRET`, `DATA_RETENTION_DAYS`, `DATABASE_CA_CERT`). Never print `.env` values.

## Layout
- `app/page.tsx` (~1000 lines) — whole client dashboard; views: overview / developers / devices / reports. Also builds the per-developer `settings.json` env block (~line 950).
- `app/api/ingest/response` (Stop-hook POST, device bearer), `app/api/install` (public Node installer script: writes env + hook into the user's `~/.claude`; token comes from `CT_TOKEN` env), `app/api/dashboard/daily` (per-user day digest + optimization flags; Daily tab)
- `app/api/otlp/v1/{metrics,logs}/route.ts` — thin wrappers over `receiveTelemetry` in `lib/otlp.ts`
- `app/api/dashboard/route.ts` (aggregates), `dashboard/prompts/route.ts` (search, cursor pagination, CSV), `dashboard/export/route.ts` (streaming CSV)
- `app/api/admin/developers[/id/devices]`, `admin/devices/[id]` — enroll users/devices, revoke keys
- `app/api/auth/{login,logout,session}` — single admin via env creds, HMAC cookie `codepulse_admin` (8h)
- `app/api/maintenance/retention` — Vercel cron (`vercel.json`, 03:00 daily), bearer `CRON_SECRET`
- `lib/otlp.ts` parse + ingest, `lib/db.ts` pool + `$1`→`?` SQL compiler, `lib/auth.ts`, `lib/http.ts` bounded JSON body, `lib/report-filters.ts` zod filter parsing (max 366 days)

## Data model (migrations 001-003)
- `developers` (name, email unique-lowercase, active) → `devices` (sha256 `token_hash`, `last_seen_at`, `revoked_at`)
- `usage_events`: one row per metric point/log event. `event_kind` in token|cost|session|active_time|lines_of_code|commit|pull_request|request|tool|prompt|session_start|session_end|tool_decision; `value` = metric value, or 1 for log events. `event_key` = sha256 dedupe key (insert is `ON DUPLICATE KEY UPDATE event_key = event_key`).
- `prompt_events`: prompt text only (`LONGTEXT`, FULLTEXT index), from `user_prompt` events. Retention 30 days hardcoded; usage retention = `DATA_RETENTION_DAYS` (30–3650, default 365).
- `request_events` (003): one row per `api_request` (prompt_id, per-request tokens, cost_usd). Kept separate from `usage_events` so token sums are not double counted. `prompt_events.prompt_id` links prompt → requests.
- `response_events` (003): first 1000 chars of each reply, posted by the Stop hook; 30-day retention. Linked to a prompt by device+session+time (no shared id).
- `admin_login_limits`: per-email-hash login attempt window (5 tries / 15 min).

## Ingestion rules (lib/otlp.ts)
- Auth: `Authorization: Bearer cp_live_…` → sha256 → active device + active developer. Body cap 1 MB, 2000 records/batch, content-type must be `application/json`.
- Only allowlisted metrics/events are kept; other attributes are dropped. Stored: session.id, model, `vcs.repository.name`, metric type, timestamp, prompt text. NOT stored: full responses, tool inputs/outputs, account UUID.
- Prompt text is sensitive (admin-visible, 30 days). Developers must be told before enrollment.

## Conventions / gotchas
- Next.js here has breaking changes: read `node_modules/next/dist/docs/` before changing app code (see AGENTS.md).
- Use `lib/db` `query`/`execute`/`transaction` with `$n` placeholders; never string-interpolate user values.
- Mutating admin routes check `isAdminAuthenticated()` and `originIsSame()`; keep both on new routes.
- Prod DB pool size is 2 (`lib/db.ts`) — avoid adding many parallel queries per request.
- Cost is an API-equivalent estimate, not the subscription invoice. Attribution is per enrollment token, not proof of identity.
- Migrations must stay idempotent (`IF NOT EXISTS`).
- `.remember/` and `.next-dev/` are tooling output, not source.

## Known issues (from 2026-12-01 review, unfixed)
- ~~`/api/auth/session` adminEmail leak~~ fixed. The login limiter is still email-keyed; an attacker who knows the admin email can still lock it out for 15 min.
- Retention deletes cap at 10k rows per run, so backlog can outgrow daily cleanup.
- Model filter zeroes session/commit metrics (those rows have no model).
- Dashboard summary issues ~10 scan subqueries; prod pool=2 can starve OTLP ingest.
- `migrate.mjs` now ignores errno 1060/1061 so `ALTER ADD COLUMN/KEY` re-runs; other statements still need `IF NOT EXISTS`.
- No tests for auth, routes, or CSV export.

## Status
Built 2026-12-01: prompt_id + request cost capture, response previews via Stop hook, install script, Daily tab. Migration 003 must be run (`npm run db:migrate`). Not done: email/Slack delivery (dashboard only by decision), AI summaries (free truncation only), timezone is UTC (IST users' day boundary is 05:30 off).
