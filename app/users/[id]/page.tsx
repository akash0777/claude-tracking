"use client";

import { use, useEffect, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import DateRangePicker from "../../date-range-picker";
import {
  Activity,
  ArrowLeft,
  Bot,
  CalendarDays,
  CircleAlert,
  FileBarChart,
  Laptop,
  Moon,
  Sun,
  Users,
} from "lucide-react";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import "../../dashboard.css";

type Part = { key: string; label: string; weight: number; points: number | null; value: string; rule: string };
type Report = {
  days: number;
  developer: { name: string; email: string | null; active: boolean };
  devices: { name: string; lastSeenAt: string | null; revoked: boolean }[];
  totals: Record<"prompts" | "sessions" | "requests" | "toolCalls" | "activeDays" | "input" | "output" | "cacheRead" | "cacheCreation" | "tokens" | "cost" | "activeMinutes" | "lines" | "commits" | "pullRequests" | "replies" | "avgPromptChars", number>;
  metrics: { cacheHit: number | null; tracked: number | null; vagueShare: number | null; heavyPrompts: number; opusShare: number; costPerPrompt: number | null; callsPerPrompt: number | null };
  score: { score: number | null; label: string; parts: Part[]; lowConfidence: boolean };
  daily: { day: string; prompts: number; cost: number; tokens: number; cacheHit: number | null }[];
  models: { model: string; calls: number; cost: number; tokens: number }[];
  projects: { project: string; sessions: number; requests: number; cost: number }[];
  prompts: { eventKey: string; occurredAt: string; model: string | null; prompt: string; response: string | null; cost: number; requests: number; tokens: number }[];
  promptLimit: number;
};

const num = new Intl.NumberFormat("en-US");
const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 });
const compact = (v: number) => new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2 }).format(v);
const pct = (v: number | null) => (v === null ? "n/a" : `${Math.round(v * 100)}%`);
const day = (offset: number) => { const d = new Date(); d.setUTCDate(d.getUTCDate() - offset); return d.toISOString().slice(0, 10); };
const subscribe = (cb: () => void) => { window.addEventListener("storage", cb); window.addEventListener("codepulse-theme-change", cb); return () => { window.removeEventListener("storage", cb); window.removeEventListener("codepulse-theme-change", cb); }; };
const scoreColor = (s: number | null) => (s === null ? "#8a8f9c" : s >= 80 ? "#22c55e" : s >= 60 ? "#84cc16" : s >= 40 ? "#f59e0b" : "#ef4444");

function Stat({ title, value, note }: { title: string; value: string; note: string }) {
  return <div className="stat-card"><div className="stat-top"><span>{title}</span></div><div className="stat-value">{value}</div><div className="stat-foot"><span>{note}</span></div></div>;
}

export default function UserPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const theme = useSyncExternalStore(subscribe, () => (window.localStorage.getItem("codepulse-theme") === "light" ? "light" : "dark"), () => "dark");
  const [from, setFrom] = useState(() => day(6));
  const [to, setTo] = useState(() => day(0));
  const [state, setState] = useState<{ key: string; report?: Report; error?: string } | null>(null);
  const key = `${id}|${from}|${to}`;

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    let active = true;
    fetch(`/api/dashboard/user/${id}?from=${from}&to=${to}`, { cache: "no-store" })
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(res.status === 401 ? "Please sign in on the dashboard first." : body.error ?? "The request failed.");
        return body as Report;
      })
      .then((report) => { if (active) setState({ key, report }); })
      .catch((e: unknown) => { if (active) setState({ key, error: e instanceof Error ? e.message : "The request failed." }); });
    return () => { active = false; };
  }, [id, from, to, key]);

  const cur = state?.key === key ? state : null;
  const r = cur?.report;
  const setRange = (value: string, edit: "from" | "to") => {
    if (!value) return;
    if (edit === "from") { setFrom(value); if (value > to) setTo(value); } else { setTo(value); if (value < from) setFrom(value); }
  };
  const notes: string[] = [];
  if (r) {
    if (r.totals.prompts && (r.metrics.tracked ?? 0) < 0.5) notes.push("Most prompts are not linked to API calls, so cost per prompt is incomplete (older data, or logs are not being sent).");
    if (r.totals.prompts && r.totals.replies === 0) notes.push("No reply previews received: the Stop hook is not installed on this user's device.");
    if (r.metrics.cacheHit !== null && r.metrics.cacheHit < 0.6) notes.push("Low cache reuse: context is rebuilt often (new sessions, /clear, long gaps).");
    if (r.metrics.heavyPrompts) notes.push(`${r.metrics.heavyPrompts} prompt(s) used 15+ API calls: loops or very broad tasks.`);
    if (r.metrics.opusShare >= 0.7) notes.push(`${pct(r.metrics.opusShare)} of cost is Opus: Sonnet is enough for simple tasks.`);
    if (r.metrics.vagueShare !== null && r.totals.prompts >= 3 && r.metrics.vagueShare >= 0.4) notes.push("Many prompts are very short: more detail avoids retries.");
  }

  return (
    <div className="app-shell user-report-shell" data-theme={theme}>
      <aside className="sidebar">
        <Link href="/?view=overview" className="brand"><div className="brand-mark"><Bot size={19} /></div><div><b>Claude Tracking</b><small>Claude Code analytics</small></div></Link>
        <div className="nav-group">
          <div className="nav-label">WORKSPACE</div>
          <Link href="/?view=overview" className="nav-item"><Activity size={17} /><span>Overview</span></Link>
          <Link href="/?view=daily" className="nav-item"><CalendarDays size={17} /><span>Daily</span></Link>
          <Link href="/?view=developers" className="nav-item active" aria-current="page"><Users size={17} /><span>Users</span></Link>
          <Link href="/?view=devices" className="nav-item"><Laptop size={17} /><span>Devices</span></Link>
          <Link href="/?view=reports" className="nav-item"><FileBarChart size={17} /><span>Reports</span></Link>
        </div>
        <div className="sidebar-bottom">
          <div className="upgrade-card privacy-card"><CircleAlert size={17} /><b>Prompt reports enabled</b><p>Prompt text is visible to admins and retained for 30 days. Avoid sharing secrets.</p></div>
          <div className="sidebar-credit">Designed and developed by <strong>Akash Desani</strong></div>
        </div>
      </aside>
      <main className="main">
        <header className="topbar">
          <div className="breadcrumbs"><span>Workspace</span><span className="slash">/</span><Link href="/?view=developers">Users</Link><span className="slash">/</span><b>User report</b></div>
          <div className="top-actions">
            <Link href="/?view=developers" className="text-button user-report-back"><ArrowLeft size={14} /> Back to users</Link>
            <button className="icon-button" onClick={() => {
              const nextTheme = theme === "dark" ? "light" : "dark";
              window.localStorage.setItem("codepulse-theme", nextTheme);
              window.dispatchEvent(new Event("codepulse-theme-change"));
            }} title={`Switch to ${theme === "dark" ? "light" : "dark"} mode`} aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} mode`} aria-pressed={theme === "light"}>
              {theme === "dark" ? <Sun size={15} /> : <Moon size={15} />}
            </button>
          </div>
        </header>
        <div className="content user-report-page">
          <div className="page-heading user-report-heading">
            <div><div className="eyebrow"><span className="pulse-dot" /> USER REPORT</div>
              <h1>{r?.developer.name ?? "User"}</h1><p>{r ? `${r.developer.email ?? "No email"} · ${r.developer.active ? "Active" : "Inactive"} · UTC days` : "Loading user activity…"}</p></div>
            <DateRangePicker
              className="user-date-range"
              from={from}
              to={to}
              maxDate={day(0)}
              onChange={(field, value) => setRange(value, field)}
            />
          </div>
          {cur?.error && <div className="notice"><CircleAlert size={18} /><div><b>User report unavailable</b><p>{cur.error}</p></div></div>}
          {!r && !cur?.error && <div className="panel empty-state user-report-loading">Loading report…</div>}
          {r && <>
          <section className="panel score-panel">
            <div className="panel-heading"><div><h2>Approximate usage score</h2><p>A rough guide from the data below, not a performance rating. {r.score.lowConfidence ? "Low confidence: fewer than 5 prompts in this range." : ""}</p></div></div>
            <div className="score-layout">
              <div className="score-value-card">
                <div className="score-value" style={{ color: scoreColor(r.score.score) }}>{r.score.score ?? "–"}<small>/100</small></div>
                <b style={{ color: scoreColor(r.score.score) }}>{r.score.label}</b>
              </div>
              <div className="table-scroll score-table"><table>
                <thead><tr><th>Factor</th><th>Weight</th><th>Points</th><th>Your data</th><th>How it is calculated</th></tr></thead>
                <tbody>{r.score.parts.map((p) => <tr key={p.key}><td>{p.label}</td><td>{p.weight}</td><td>{p.points === null ? "skipped" : p.points}</td><td>{p.value}</td><td>{p.rule}</td></tr>)}</tbody>
              </table></div>
            </div>
            <p className="table-caption">Score = points earned ÷ weight of the factors that had enough data × 100. Skipped factors do not hurt the score.</p>
          </section>

          {notes.length > 0 && <section className="panel attention-panel"><div className="panel-heading"><div><h2>What needs attention</h2></div></div>
            {notes.map((note) => <p className="security-note" key={note}><CircleAlert size={14} /> {note}</p>)}</section>}

          <div className="stats-grid">
            <Stat title="Prompts" value={num.format(r.totals.prompts)} note={`${r.totals.sessions} sessions · ${r.totals.activeDays} active days`} />
            <Stat title="Cost (API-equivalent)" value={money.format(r.totals.cost)} note={`${r.metrics.costPerPrompt === null ? "n/a" : money.format(r.metrics.costPerPrompt)} per prompt`} />
            <Stat title="Tokens" value={compact(r.totals.tokens)} note={`in ${compact(r.totals.input)} · out ${compact(r.totals.output)}`} />
            <Stat title="Cache hit" value={pct(r.metrics.cacheHit)} note={`read ${compact(r.totals.cacheRead)} · created ${compact(r.totals.cacheCreation)}`} />
            <Stat title="API calls" value={num.format(r.totals.requests)} note={`${r.metrics.callsPerPrompt === null ? "n/a" : r.metrics.callsPerPrompt.toFixed(1)} per prompt · ${r.totals.toolCalls} tool calls`} />
            <Stat title="Tracked prompts" value={pct(r.metrics.tracked)} note="prompts linked to API calls" />
            <Stat title="Active time" value={`${Math.floor(r.totals.activeMinutes / 60)}h ${r.totals.activeMinutes % 60}m`} note={`${r.totals.activeDays} of ${r.days} days`} />
            <Stat title="Output" value={`${num.format(r.totals.lines)} lines`} note={`${r.totals.commits} commits · ${r.totals.pullRequests} PRs`} />
            <Stat title="Prompt detail" value={`${r.totals.avgPromptChars} chars`} note={`avg length · ${pct(r.metrics.vagueShare)} very short`} />
          </div>

          <section className="panel user-chart-panel">
            <div className="panel-heading"><div><h2>Daily trend</h2><p>Cost per day, with cache hit and prompts in the table</p></div></div>
            <div className="chart-wrap">{r.daily.length ? <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={r.daily} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 5" vertical={false} />
                <XAxis dataKey="day" axisLine={false} tickLine={false} tick={{ fill: "var(--chart-tick)", fontSize: 11 }} />
                <YAxis axisLine={false} tickLine={false} tick={{ fill: "var(--chart-tick)", fontSize: 11 }} width={52} tickFormatter={(v) => `$${v}`} />
                <Tooltip contentStyle={{ background: "var(--chart-tooltip-bg)", border: "1px solid var(--chart-tooltip-border)", borderRadius: 10, color: "var(--chart-tooltip-text)" }} formatter={(v) => [money.format(Number(v)), "Cost"]} />
                <Area type="monotone" dataKey="cost" stroke="#8b72ff" strokeWidth={2.5} fill="#8065ff33" />
              </AreaChart></ResponsiveContainer> : <div className="empty-state">No activity in this range.</div>}</div>
            <div className="table-scroll"><table><thead><tr><th>Day</th><th>Prompts</th><th>Tokens</th><th>Cache hit</th><th>Cost</th></tr></thead>
              <tbody>{r.daily.map((d) => <tr key={d.day}><td>{d.day}</td><td>{d.prompts}</td><td>{compact(d.tokens)}</td><td>{pct(d.cacheHit)}</td><td>{money.format(d.cost)}</td></tr>)}</tbody></table></div>
          </section>

          <div className="lower-grid user-report-grid">
            <section className="panel"><div className="panel-heading"><div><h2>Models</h2><p>From API calls</p></div></div>
              <div className="table-scroll"><table><thead><tr><th>Model</th><th>Calls</th><th>Tokens</th><th>Cost</th></tr></thead>
                <tbody>{r.models.map((m) => <tr key={m.model}><td>{m.model}</td><td>{m.calls}</td><td>{compact(m.tokens)}</td><td>{money.format(m.cost)}</td></tr>)}</tbody></table></div></section>
            <section className="panel"><div className="panel-heading"><div><h2>Projects</h2><p>Repositories worked on</p></div></div>
              <div className="table-scroll"><table><thead><tr><th>Project</th><th>Sessions</th><th>Calls</th><th>Cost</th></tr></thead>
                <tbody>{r.projects.map((x) => <tr key={x.project}><td>{x.project}</td><td>{x.sessions}</td><td>{x.requests}</td><td>{money.format(x.cost)}</td></tr>)}</tbody></table></div></section>
          </div>

          <section className="panel user-devices-panel"><div className="panel-heading"><div><h2>Devices</h2><p>Enrolled devices and latest telemetry</p></div></div>
            <div className="table-scroll"><table><thead><tr><th>Device</th><th>Last telemetry</th><th>Status</th></tr></thead>
              <tbody>{r.devices.map((d) => <tr key={d.name}><td>{d.name}</td><td>{d.lastSeenAt ? new Date(d.lastSeenAt).toLocaleString() : "Never"}</td><td>{d.revoked ? "Revoked" : "Active"}</td></tr>)}</tbody></table></div></section>

          <section className="panel developer-panel"><div className="panel-heading"><div><h2>Prompts and replies</h2><p>Latest {r.promptLimit} in this range. Prompt text is admin-only and kept 30 days.</p></div></div>
            <div className="prompt-list">{r.prompts.map((item) => <article className="prompt-record" key={item.eventKey}>
              <div className="prompt-record-meta"><span>{new Date(item.occurredAt).toLocaleString()}</span><span>{item.model ?? (item.requests ? "Model not reported" : "No API data linked")}</span><span>{item.requests} calls · {compact(item.tokens)} tokens · {money.format(item.cost)}</span></div>
              <pre className="prompt-content"><b>Asked:</b> {item.prompt}{item.response ? `\n\nGot: ${item.response}` : ""}</pre></article>)}
              {!r.prompts.length && <div className="empty-state">No prompts in this range.</div>}</div></section>
        </>}
        <footer className="footer user-report-footer"><span><CircleAlert size={14} /> Prompt text is admin-only and retained for 30 days</span><span>Usage score is a rough data indicator, not a performance rating.</span></footer>
        </div>
      </main>
    </div>
  );
}
