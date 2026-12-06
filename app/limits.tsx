"use client";

import { useEffect, useState } from "react";

type Device = { name: string; lastSeenAt: string | null; revoked: boolean; tokens5h: number; tokensWeek: number; costWeek: number };
type User = {
  id: string; name: string; email: string; cost5h: number; tokens5h: number; costWeek: number; tokensWeek: number;
  pct5h: number; pctWeek: number; resetsAt: string | null; devices: Device[];
  real: { fiveHour: number | null; fiveHourResetsAt: string | null; sevenDay: number | null; sevenDayResetsAt: string | null; updatedAt: string } | null;
};
type Payload = { limit5h: number; limitWeek: number; users: User[] };

const num = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 });
const tone = (p: number) => (p >= 0.9 ? "#dc2626" : p >= 0.7 ? "#d97706" : "#16a34a");

function Bar({ value, real }: { value: number; real?: boolean }) {
  return (
    <div style={{ minWidth: 120 }}>
      <b style={{ color: tone(value) }}>{(value * 100).toFixed(0)}%</b> <small>{real ? "real" : "est."}</small>
      <div style={{ height: 6, borderRadius: 3, background: "rgba(128,128,128,.25)", marginTop: 3 }}>
        <div style={{ height: 6, borderRadius: 3, width: `${Math.min(100, value * 100)}%`, background: tone(value) }} />
      </div>
    </div>
  );
}

export default function LimitsReport() {
  const [data, setData] = useState<Payload | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    const load = () => fetch("/api/dashboard/limits", { cache: "no-store" })
      .then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error); setData(j); setError(""); })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : "Could not load limits."));
    void load();
    const timer = setInterval(load, 60_000);
    return () => clearInterval(timer);
  }, []);

  return (
    <>
      <div className="page-heading"><div><h1>Plan limit usage</h1><p>
        Rolling last 5 hours and last 7 days, per user and device. Real = reported by the user&apos;s Claude Code statusline (needs the updated installer; Team plan support unconfirmed). Est. = API-equivalent cost vs a budget of {data ? `${usd.format(data.limit5h)} / 5h and ${usd.format(data.limitWeek)} / week` : "…"} (set PLAN_LIMIT_5H_USD and PLAN_LIMIT_WEEK_USD). Claude doesn&apos;t report the real limit for estimates, so calibrate: note the cost shown when a user actually gets blocked.
      </p></div></div>
      {error && <p role="alert">{error}</p>}
      {data && <section className="panel"><div className="table-scroll"><table>
        <thead><tr><th>User / device</th><th>5h used</th><th>5h tokens</th><th>5h resets ~</th><th>Week used</th><th>Week tokens</th><th>Week cost</th></tr></thead>
        <tbody>{data.users.flatMap((u) => [
          <tr key={u.id}>
            <td><b>{u.name}</b> <small>({u.devices.filter((d) => !d.revoked).length} devices)</small></td>
            <td><Bar value={u.real?.fiveHour ?? u.pct5h} real={u.real?.fiveHour != null} /></td><td>{num.format(u.tokens5h)}</td>
            <td>{(u.real?.fiveHourResetsAt ?? u.resetsAt) ? new Date((u.real?.fiveHourResetsAt ?? u.resetsAt)!).toLocaleTimeString() : "no use"}</td>
            <td><Bar value={u.real?.sevenDay ?? u.pctWeek} real={u.real?.sevenDay != null} /></td><td>{num.format(u.tokensWeek)}</td><td>{usd.format(u.costWeek)}</td>
          </tr>,
          ...u.devices.map((d, i) => (
            <tr key={`${u.id}-${i}`} style={{ opacity: d.revoked ? 0.5 : 0.85 }}>
              <td style={{ paddingLeft: 28 }}>↳ {d.name}{d.revoked ? " (revoked)" : ""}</td>
              <td /><td>{num.format(d.tokens5h)}</td><td />
              <td /><td>{num.format(d.tokensWeek)}</td><td>{usd.format(d.costWeek)}</td>
            </tr>
          )),
        ])}</tbody>
      </table></div></section>}
    </>
  );
}
