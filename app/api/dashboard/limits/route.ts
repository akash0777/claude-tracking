import { NextResponse } from "next/server";
import type { RowDataPacket } from "mysql2";
import { isAdminAuthenticated } from "@/lib/auth";
import { query } from "@/lib/db";

export const runtime = "nodejs";

const n = (value: unknown) => {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
};
// Claude does not expose real plan limits through telemetry, so this is an admin-calibrated API-equivalent USD budget.
const budget = (name: string, fallback: number) => {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
};

export async function GET() {
  if (!(await isAdminAuthenticated())) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  const limit5h = budget("PLAN_LIMIT_5H_USD", 15);
  const limitWeek = budget("PLAN_LIMIT_WEEK_USD", 150);
  const sum = (since: string, col: string) =>
    `COALESCE(SUM(CASE WHEN r.occurred_at >= UTC_TIMESTAMP(3) - INTERVAL ${since} THEN ${col} END), 0)`;
  const tokens = "r.input_tokens + r.output_tokens + r.cache_read_tokens + r.cache_creation_tokens";

  try {
    // One query only: the prod pool size is 2. Grouped per device so every enrolled device is listed.
    const rows = await query<RowDataPacket>(
      `SELECT d.id AS developer_id, d.name AS developer_name, v.id AS device_id, v.name AS device_name,
         v.last_seen_at, v.revoked_at,
         ${sum("5 HOUR", "r.cost_usd")} AS cost_5h, ${sum("5 HOUR", tokens)} AS tokens_5h,
         ${sum("7 DAY", "r.cost_usd")} AS cost_week, ${sum("7 DAY", tokens)} AS tokens_week,
         MIN(CASE WHEN r.occurred_at >= UTC_TIMESTAMP(3) - INTERVAL 5 HOUR THEN r.occurred_at END) AS window_start
       FROM developers d
       LEFT JOIN devices v ON v.developer_id = d.id
       LEFT JOIN request_events r ON r.device_id = v.id AND r.occurred_at >= UTC_TIMESTAMP(3) - INTERVAL 7 DAY
       WHERE d.active = true
       GROUP BY d.id, d.name, v.id, v.name, v.last_seen_at, v.revoked_at, v.created_at
       ORDER BY d.name, v.created_at`,
    );

    // Real numbers reported by the statusline hook. A window whose reset time has passed is stale, so ignore it.
    const snaps = await query<RowDataPacket>(
      `SELECT developer_id, five_hour_pct, five_hour_resets_at, seven_day_pct, seven_day_resets_at, updated_at
       FROM limit_snapshots WHERE updated_at >= UTC_TIMESTAMP(3) - INTERVAL 8 DAY ORDER BY updated_at`,
    );
    const now = Date.now();
    const real = new Map<string, { fiveHour: number | null; fiveHourResetsAt: string | null; sevenDay: number | null; sevenDayResetsAt: string | null; updatedAt: string }>();
    const live = (pct: unknown, resets: unknown) => pct !== null && pct !== undefined && (!resets || new Date(resets as string).getTime() > now);
    for (const s of snaps) { // ordered by updated_at, so the newest snapshot per user wins
      const key = String(s.developer_id);
      const prev = real.get(key);
      real.set(key, {
        fiveHour: live(s.five_hour_pct, s.five_hour_resets_at) ? n(s.five_hour_pct) / 100 : prev?.fiveHour ?? null,
        fiveHourResetsAt: live(s.five_hour_pct, s.five_hour_resets_at) ? s.five_hour_resets_at : prev?.fiveHourResetsAt ?? null,
        sevenDay: live(s.seven_day_pct, s.seven_day_resets_at) ? n(s.seven_day_pct) / 100 : prev?.sevenDay ?? null,
        sevenDayResetsAt: live(s.seven_day_pct, s.seven_day_resets_at) ? s.seven_day_resets_at : prev?.sevenDayResetsAt ?? null,
        updatedAt: s.updated_at,
      });
    }

    type Device = { name: string; lastSeenAt: string | null; revoked: boolean; tokens5h: number; tokensWeek: number; costWeek: number };
    const users = new Map<string, {
      id: string; name: string; cost5h: number; tokens5h: number; costWeek: number; tokensWeek: number;
      windowStart: string | null; devices: Device[];
    }>();
    for (const row of rows) {
      const id = String(row.developer_id);
      let user = users.get(id);
      if (!user) {
        user = { id, name: row.developer_name, cost5h: 0, tokens5h: 0, costWeek: 0, tokensWeek: 0, windowStart: null, devices: [] };
        users.set(id, user);
      }
      if (!row.device_id) continue;
      user.cost5h += n(row.cost_5h); user.tokens5h += n(row.tokens_5h);
      user.costWeek += n(row.cost_week); user.tokensWeek += n(row.tokens_week);
      if (row.window_start && (!user.windowStart || row.window_start < user.windowStart)) user.windowStart = row.window_start;
      user.devices.push({
        name: row.device_name, lastSeenAt: row.last_seen_at, revoked: Boolean(row.revoked_at),
        tokens5h: n(row.tokens_5h), tokensWeek: n(row.tokens_week), costWeek: n(row.cost_week),
      });
    }

    return NextResponse.json({
      limit5h, limitWeek,
      users: [...users.values()].map((u) => ({
        ...u,
        pct5h: u.cost5h / limit5h,
        pctWeek: u.costWeek / limitWeek,
        real: real.get(u.id) ?? null,
        resetsAt: u.windowStart ? new Date(new Date(u.windowStart).getTime() + 5 * 3600_000).toISOString() : null,
      })).sort((a, b) => Math.max(b.pct5h, b.pctWeek) - Math.max(a.pct5h, a.pctWeek)),
    });
  } catch (error) {
    console.error("Could not build the limits report.", error);
    return NextResponse.json({ error: "Limits report is temporarily unavailable." }, { status: 503 });
  }
}
