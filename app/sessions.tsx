"use client";

import { useEffect, useState } from "react";

type Session = {
  sessionId: string; developer: string; device: string; startedAt: string; endedAt: string; requests: number; prompts: number;
  model: string | null; input: number; output: number; cacheRead: number; cacheCreation: number; tokens: number; cost: number;
};

const num = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 });
const minutes = (a: string, b: string) => Math.max(1, Math.round((new Date(b).getTime() - new Date(a).getTime()) / 60_000));
const today = () => new Date().toISOString().slice(0, 10);

export default function SessionsReport() {
  const [day, setDay] = useState(today);
  const [result, setResult] = useState<{ day: string; sessions?: Session[]; limit?: number; error?: string } | null>(null);
  useEffect(() => {
    let active = true;
    fetch(`/api/dashboard/sessions?from=${day}&to=${day}`, { cache: "no-store" })
      .then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error); return j; })
      .then((j) => { if (active) setResult({ day, sessions: j.sessions, limit: j.limit }); })
      .catch((e: unknown) => { if (active) setResult({ day, error: e instanceof Error ? e.message : "Could not load sessions." }); });
    return () => { active = false; };
  }, [day]);
  const current = result?.day === day ? result : null;

  return (
    <>
      <div className="page-heading"><div><h1>Sessions</h1><p>Tokens and cost per Claude Code session (UTC day), highest cost first. Cache read is shown separately because it dominates raw token totals.</p></div></div>
      <label className="member-filter-field"><span>Day</span><input type="date" value={day} max={today()} onChange={(e) => e.target.value && setDay(e.target.value)} /></label>
      {current?.error && <p role="alert">{current.error}</p>}
      {!current && <p>Loading…</p>}
      {current?.sessions && !current.sessions.length && <p>No sessions with API calls on this day.</p>}
      {current?.sessions && current.sessions.length > 0 && <section className="panel"><div className="table-scroll"><table>
        <thead><tr><th>User</th><th>Device</th><th>Started</th><th>Min</th><th>Prompts</th><th>Calls</th><th>Input</th><th>Output</th><th>Cache read</th><th>Total tokens</th><th>Cost</th><th>Session</th></tr></thead>
        <tbody>{current.sessions.map((s) => <tr key={`${s.sessionId}-${s.device}`}>
          <td>{s.developer}</td><td>{s.device}</td><td>{new Date(s.startedAt).toLocaleTimeString()}</td>
          <td>{minutes(s.startedAt, s.endedAt)}</td><td>{s.prompts}</td><td>{s.requests}</td>
          <td>{num.format(s.input)}</td><td>{num.format(s.output)}</td><td>{num.format(s.cacheRead)}</td>
          <td>{num.format(s.tokens)}</td><td>{usd.format(s.cost)}</td><td title={s.sessionId}>{s.sessionId.slice(0, 8)}</td>
        </tr>)}</tbody>
      </table></div>{current.sessions.length >= (current.limit ?? 200) && <p>Showing the top {current.limit} sessions by cost.</p>}</section>}
    </>
  );
}
