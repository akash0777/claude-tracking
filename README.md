# Claude Tracking — Claude Code team usage monitor

Claude Tracking receives Claude Code's native OpenTelemetry metrics and events, attributes them to registered developer devices, and displays live team, project, model, session, and prompt reports.

## What it tracks

- Session and API request counts
- Input, output, cache-read, and cache-creation tokens
- Model and repository name
- Claude Code-reported prompt text (30-day retention), prompt counts, cost, tool events, commits, and pull requests when emitted by the installed Claude Code version
- Developer-level and daily developer reports with date, developer, model, project, and session filters
- Per-developer model/token/cost breakdowns and searchable, paginated prompt reports
- Separate Overview, Users, Devices, and Reports sections, with dark/light theme selection saved in the browser
- Filter-matched streaming CSV exports with prompt counts, tokens, cache usage, costs, active time, commits, pull requests, models, and projects; prompt text has a separate filtered export
- Device last-seen time and daily/weekly/monthly-style date-range summaries

Prompt text is sensitive: it is visible to workspace admins and retained for 30 days. The generated developer settings enable prompt logging. Tell developers before enabling it and ask them not to include credentials or other secrets in prompts. The install hook also posts the first 1000 characters of each Claude reply (30-day retention) for the Daily tab. Claude Tracking does **not** store full responses, source code, tool inputs/outputs, transcripts, account UUIDs, host IDs, or full repository URLs. The OTLP API stores only prompt text from `user_prompt` events, per-request token/cost numbers from `api_request` events, and discards other unrecognized attributes.

## Important shared-seat limitation

Claude Code telemetry does not establish which person was at a shared Claude account. Claude Tracking maps each enrollment token to a developer and device. Install a unique token in each junior's own OS user profile. If multiple people use the same OS profile or copy the same token, Claude Tracking cannot reliably distinguish them. This is activity attribution, not proof of identity or productivity.

For subscription seats, the cost metric is an **API-equivalent estimate**, not the invoice or the shared subscription's actual cost. Claude Code documents that subscription plan usage is included in the plan; use Anthropic's organization analytics for authoritative billing.

## MySQL connection

The app uses MySQL 8.0 or newer. Create a database (for example, `tracking`) and set `DATABASE_URL` in `.env.local`:

```env
DATABASE_URL=mysql://root:your-password@localhost:3306/tracking
```

Replace the username, password, and database name with the values configured in your MySQL installation. URL-encode special characters in the username or password. `localhost` only works when the app is running on the same computer as MySQL.

For a hosted database, use its MySQL connection URL and enable TLS by adding `?ssl-mode=REQUIRED` (or `&ssl-mode=REQUIRED` if the URL already has query parameters).

## Deploy with Vercel and hosted MySQL

1. Create a hosted MySQL database and a Vercel project. Ensure the database accepts connections from the deployed app.
2. Set the following encrypted environment variables in Vercel, using [.env.example](./.env.example) as a checklist:
   - `DATABASE_URL`: MySQL connection URL reachable from Vercel (include `?ssl-mode=REQUIRED` for TLS)
   - `ADMIN_EMAIL`: dashboard administrator email
   - `ADMIN_PASSWORD`: unique password with at least 16 characters
   - `AUTH_SECRET`: random secret with at least 32 characters
   - `CRON_SECRET`: random secret for the scheduled retention endpoint
   - `DATA_RETENTION_DAYS`: optional, defaults to 365
3. Run the initial schema migration against that database:
   ```bash
   DATABASE_URL='mysql://...' npm run db:migrate
   ```
4. Deploy the project. Set the same environment variables in the production deployment before opening the dashboard.
5. Sign in with `ADMIN_EMAIL` and `ADMIN_PASSWORD`, then create an enrollment for each developer/device.

Generate secrets locally (do not commit them):

```bash
openssl rand -base64 48
```

The migrations are idempotent and can be run again safely. Back up the database and restrict database credentials to this application.

## Enroll Claude Code

**Easiest:** after creating a device, the dashboard shows a one-line install command (needs Node.js on the user's PC). It merges the settings, installs the reply-preview Stop hook, and backs up `settings.json`. Open the dashboard through the LAN IP/hostname users can reach, not `localhost`, because the endpoint in the command comes from the browser URL. The **Daily** tab then shows each user's day with no further action.

1. In **Users**, create a user and their first unique device enrollment. Use **Devices** to add profiles or revoke device keys, and **Reports** for detailed filtered usage and CSV exports.
2. On that developer's computer, merge the generated `env` object into the user-level Claude Code settings file:
   - macOS/Linux: `~/.claude/settings.json`
   - Windows: `%USERPROFILE%\.claude\settings.json`
3. Preserve existing settings, save the file, and restart Claude Code.
4. Start and use Claude Code. Telemetry is exported periodically; it is not retroactive.

Use one generated device key per OS profile/device. The dashboard stores only the SHA-256 hash of each device key. Revoke a device immediately if its key is exposed or the developer leaves the team.

The generated configuration uses Claude Code's OpenTelemetry `http/json` exporter, enables user prompt logging, and disables response and tool-detail logging. Existing installations must update their settings and restart Claude Code; prompt text is not backfilled. The device view shows the most recent prompt event received within 30 days as an operational signal, not proof that prompt logging is configured when no prompt appears. Repository names require Claude Code 2.1.269 or newer and are enabled for project reporting; full repository URLs are not retained.

## Local development

1. Install Node.js 20.9 or newer.
2. Copy `.env.example` to `.env.local` and fill in the values.
3. Run `npm install` and `npm run db:migrate`.
4. Run `npm run dev`, then open http://localhost:3000.

The dashboard requires a reachable MySQL database; it intentionally does not fall back to mock or in-memory usage data. For local setup, use the MySQL URL format above and ensure the database server and named database already exist before running migrations.

## Security and operations

- Serve the app and OTLP endpoint over HTTPS. Device keys are bearer credentials.
- Keep `.env.local`, device keys, and database credentials out of source control.
- The admin cookie is HTTP-only, signed, SameSite strict, and expires after eight hours.
- The OTLP receiver enforces payload/record limits, authenticates each device, stores user prompt text separately from usage aggregates, discards unrecognized fields, and deduplicates retried events.
- A daily Vercel Cron route deletes prompt text after 30 days and usage events older than `DATA_RETENTION_DAYS`; configure `CRON_SECRET` in Vercel.
- Configure provider-level firewall/rate limits and database backups for your deployment. Review the monitoring policy with developers before enrollment.

## Data source and limitations

Claude Tracking uses Claude Code's documented native [OpenTelemetry monitoring](https://code.claude.com/docs/en/monitoring-usage), not local transcript scraping. Telemetry only starts after a developer configures the exporter and runs Claude Code. Offline sessions are not uploaded until Claude Code itself exports them; there is no transcript or prompt backfill. Available metrics and event attributes vary by Claude Code version.

Session duration is not presented as time spent coding. Prefer the Claude Code active-time metric for activity context; neither metric is a productivity score. Email/Slack scheduled reports, GitHub integration, SSO, and organization-wide managed-settings rollout are not part of this initial implementation.
