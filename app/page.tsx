"use client";

import { FormEvent, ReactNode, useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import {
  Activity,
  Bot,
  BriefcaseBusiness,
  CalendarDays,
  Check,
  CircleAlert,
  Clipboard,
  Clock,
  Download,
  FileBarChart,
  Gauge,
  GitPullRequest,
  Laptop,
  LogOut,
  Moon,
  RefreshCw,
  ShieldCheck,
  Sun,
  Users,
  Wallet,
  Zap,
} from "lucide-react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import Link from "next/link";
import DateRangePicker from "./date-range-picker";
import LimitsReport from "./limits";
import SessionsReport from "./sessions";
import "./dashboard.css";

type Summary = {
  developers: number;
  activeToday: number;
  sessions: number;
  requests: number;
  prompts: number;
  tokens: number;
  apiEquivalentCost: number;
  activeTimeSeconds: number;
  commits: number;
  pullRequests: number;
};

type DeveloperUsage = {
  id: string;
  name: string;
  email: string | null;
  active: boolean;
  sessions: number;
  requests: number;
  tokens: number;
  api_equivalent_cost: number;
  prompts: number;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_creation_tokens: number;
  active_time_seconds: number;
  commits: number;
  pull_requests: number;
  last_active: string | null;
};

type SessionUsage = {
  developer: string;
  session_id: string;
  first_seen: string;
  last_seen: string;
  project: string | null;
  model: string | null;
  tokens: number;
  input_tokens: number;
  output_tokens: number;
  requests: number;
  tool_calls: number;
};

type ProjectUsage = {
  project: string;
  developers: number;
  sessions: number;
  tokens: number;
  requests: number;
  last_active: string;
};

type DashboardPayload = {
  days: number;
  from: string;
  to: string;
  summary: Summary;
  developers: DeveloperUsage[];
  trend: { day: string; tokens: number; api_equivalent_cost: number; requests: number; prompts: number }[];
  models: { model: string; tokens: number }[];
  projects: ProjectUsage[];
  sessions: SessionUsage[];
  modelOptions: string[];
  projectOptions: string[];
  developerModels: {
    developer_id: string;
    developer: string;
    email: string | null;
    model: string;
    tokens: number;
    api_equivalent_cost: number;
    requests: number;
    prompts: number;
  }[];
  daily: {
    day: string;
    developer_id: string;
    developer: string;
    email: string | null;
    models: string;
    projects: string;
    sessions: number;
    requests: number;
    prompts: number;
    tool_calls: number;
    tokens: number;
    input_tokens: number;
    output_tokens: number;
    cache_read_tokens: number;
    cache_creation_tokens: number;
    api_equivalent_cost: number;
    active_time_seconds: number;
    commits: number;
    pull_requests: number;
  }[];
};

type Device = {
  id: string;
  name: string;
  createdAt: string;
  lastSeenAt: string | null;
  lastPromptAt: string | null;
  revokedAt: string | null;
};

type AdminDeveloper = {
  id: string;
  name: string;
  email: string | null;
  active: boolean;
  created_at: string;
  devices: Device[];
};

type Enrollment = {
  developer: { id: string; name: string; email: string | null };
  device: { id: string; name: string };
  token: string;
};

type AuthStatus = {
  configured: boolean;
  authenticated: boolean;
};

const numberFormat = new Intl.NumberFormat("en-US");
const moneyFormat = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 2,
});
type Theme = "dark" | "light";

function getThemeSnapshot(): Theme {
  return window.localStorage.getItem("codepulse-theme") === "light" ? "light" : "dark";
}

function getServerThemeSnapshot(): Theme {
  return "dark";
}

function subscribeToTheme(onChange: () => void) {
  window.addEventListener("storage", onChange);
  window.addEventListener("codepulse-theme-change", onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener("codepulse-theme-change", onChange);
  };
}

function saveTheme(theme: Theme) {
  window.localStorage.setItem("codepulse-theme", theme);
  window.dispatchEvent(new Event("codepulse-theme-change"));
}

function dateRange(days: number) {
  const to = new Date().toISOString().slice(0, 10);
  const from = new Date(`${to}T00:00:00.000Z`);
  from.setUTCDate(from.getUTCDate() - days + 1);
  return { from: from.toISOString().slice(0, 10), to };
}

function compact(value: number) {
  return new Intl.NumberFormat("en-US", {
    notation: "compact",
    maximumFractionDigits: 2,
  }).format(value);
}

function formattedDate(value: string | null | undefined) {
  if (!value) return "No telemetry yet";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Unknown" : date.toLocaleString();
}

function formattedActiveTime(seconds: number) {
  const totalMinutes = Math.round(seconds / 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return hours ? `${hours}h ${minutes}m` : `${minutes}m`;
}

async function responseJson<T>(response: Response): Promise<T> {
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(typeof data.error === "string" ? data.error : "The request failed.");
  }
  return data as T;
}

function App() {
  const [auth, setAuth] = useState<AuthStatus | null>(null);
  const [authError, setAuthError] = useState("");

  const refreshAuth = useCallback(async () => {
    try {
      const status = await responseJson<AuthStatus>(await fetch("/api/auth/session", { cache: "no-store" }));
      setAuth(status);
      setAuthError("");
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : "Could not connect to Claude Tracking.");
    }
  }, []);

  useEffect(() => {
    let active = true;
    fetch("/api/auth/session", { cache: "no-store" })
      .then((response) => responseJson<AuthStatus>(response))
      .then((status) => {
        if (active) setAuth(status);
      })
      .catch((error: unknown) => {
        if (active) {
          setAuthError(error instanceof Error ? error.message : "Could not connect to Claude Tracking.");
        }
      });
    return () => {
      active = false;
    };
  }, []);

  if (!auth && !authError) {
    return <main className="center-screen"><div className="loading-mark"><Bot size={24} /></div><p>Connecting to Claude Tracking…</p></main>;
  }

  if (authError) {
    return <main className="center-screen"><Notice title="Dashboard unavailable" message={authError} /></main>;
  }

  if (!auth?.configured) {
    return <SetupRequired />;
  }

  if (!auth.authenticated) {
    return <Login onLogin={refreshAuth} />;
  }

  return <Dashboard onLogout={refreshAuth} />;
}

function Notice({ title, message }: { title: string; message: string }) {
  return <div className="notice"><CircleAlert size={18} /><div><b>{title}</b><p>{message}</p></div></div>;
}

function SetupRequired() {
  return (
    <main className="center-screen">
      <section className="setup-card">
        <div className="brand-mark"><Bot size={20} /></div>
        <h1>Finish Claude Tracking setup</h1>
        <p>Configure a MySQL database and the admin credentials before starting the dashboard.</p>
        <pre>{`DATABASE_URL=mysql://user:password@localhost:3306/database
ADMIN_EMAIL=admin@your-company.com
ADMIN_PASSWORD=use-a-long-unique-password
AUTH_SECRET=generate-at-least-32-random-characters`}</pre>
        <p className="subtle">Then run <code>npm run db:migrate</code> and restart the app. Keep these values in your hosting provider’s encrypted environment variables.</p>
      </section>
    </main>
  );
}

function Login({ onLogin }: { onLogin: () => Promise<void> }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    setError("");
    try {
      await responseJson(await fetch("/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, password }),
      }));
      await onLogin();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Sign-in failed.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="center-screen">
      <section className="login-card">
        <div className="brand-mark"><Bot size={20} /></div>
        <p className="eyebrow">PRIVATE TEAM ANALYTICS</p>
        <h1>Sign in to Claude Tracking</h1>
        <p className="subtle">Claude Code usage, attributed to registered developers and devices.</p>
        <form onSubmit={submit} className="stack-form">
          <label>Email<input type="email" autoComplete="username" required value={email} onChange={(event) => setEmail(event.target.value)} /></label>
          <label>Password<input type="password" autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)} /></label>
          {error && <p className="form-error">{error}</p>}
          <button className="primary-button wide" disabled={submitting}>{submitting ? "Signing in…" : "Sign in"}</button>
        </form>
      </section>
    </main>
  );
}

function Dashboard({ onLogout }: { onLogout: () => Promise<void> }) {
  const [rangePreset, setRangePreset] = useState("7");
  const [dateFilter, setDateFilter] = useState(() => dateRange(7));
  const [developerFilter, setDeveloperFilter] = useState("");
  const [modelFilter, setModelFilter] = useState("");
  const [projectFilter, setProjectFilter] = useState("");
  const [sessionFilter, setSessionFilter] = useState("");
  const [sessionInput, setSessionInput] = useState("");
  const [view, setView] = useState<"overview" | "daily" | "limits" | "sessions" | "developers" | "devices" | "reports">("overview");
  const theme = useSyncExternalStore(subscribeToTheme, getThemeSnapshot, getServerThemeSnapshot);
  const [data, setData] = useState<DashboardPayload | null>(null);
  const [adminDevelopers, setAdminDevelopers] = useState<AdminDeveloper[]>([]);
  const [enrollment, setEnrollment] = useState<Enrollment | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const dashboardUrl = useMemo(() => {
    const params = new URLSearchParams({ from: dateFilter.from, to: dateFilter.to });
    if (developerFilter) params.set("developerId", developerFilter);
    if (modelFilter) params.set("model", modelFilter);
    if (projectFilter) params.set("project", projectFilter);
    if (sessionFilter) params.set("sessionId", sessionFilter);
    return `/api/dashboard?${params}`;
  }, [dateFilter.from, dateFilter.to, developerFilter, modelFilter, projectFilter, sessionFilter]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    const requestedView = new URLSearchParams(window.location.search).get("view");
    if (requestedView === "daily" || requestedView === "limits" || requestedView === "sessions" || requestedView === "developers" || requestedView === "devices" || requestedView === "reports") {
      // Apply the incoming dashboard tab once; navigation after mount stays local.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setView(requestedView);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => setSessionFilter(sessionInput.trim()), 350);
    return () => window.clearTimeout(timer);
  }, [sessionInput]);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [dashboard, team] = await Promise.all([
        fetch(dashboardUrl, { cache: "no-store" }).then((response) => responseJson<DashboardPayload>(response)),
        fetch("/api/admin/developers", { cache: "no-store" }).then((response) => responseJson<{ developers: AdminDeveloper[] }>(response)),
      ]);
      setData(dashboard);
      setAdminDevelopers(team.developers);
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : "Could not load dashboard data.";
      setError(message);
      if (message === "Unauthorized.") await onLogout();
    } finally {
      setLoading(false);
    }
  }, [dashboardUrl, onLogout]);

  useEffect(() => {
    let active = true;
    Promise.all([
      fetch(dashboardUrl, { cache: "no-store" }).then((response) => responseJson<DashboardPayload>(response)),
      fetch("/api/admin/developers", { cache: "no-store" }).then((response) => responseJson<{ developers: AdminDeveloper[] }>(response)),
    ])
      .then(([dashboard, team]) => {
        if (!active) return;
        setData(dashboard);
        setAdminDevelopers(team.developers);
        setError("");
      })
      .catch(async (reason: unknown) => {
        if (!active) return;
        const message = reason instanceof Error ? reason.message : "Could not load dashboard data.";
        setError(message);
        if (message === "Unauthorized.") await onLogout();
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [dashboardUrl, onLogout]);

  async function logout() {
    setLoggingOut(true);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
      await onLogout();
    } finally {
      setLoggingOut(false);
    }
  }

  async function exportCsv() {
    const link = document.createElement("a");
    link.href = dashboardUrl.replace("/api/dashboard?", "/api/dashboard/export?");
    link.click();
  }

  const chartData = useMemo(() => (data?.trend ?? []).map((point) => ({
    ...point,
    day: new Date(`${point.day}T00:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" }),
  })), [data?.trend]);

  return (
    <div className="app-shell" data-theme={theme}>
      <aside className="sidebar">
        <div className="brand"><div className="brand-mark"><Bot size={19} /></div><div><b>Claude Tracking</b><small>Claude Code analytics</small></div></div>
        <div className="nav-group">
          <div className="nav-label">WORKSPACE</div>
          <button className={`nav-item ${view === "overview" ? "active" : ""}`} onClick={() => setView("overview")}><Activity size={17} /><span>Overview</span></button>
          <button className={`nav-item ${view === "daily" ? "active" : ""}`} onClick={() => setView("daily")}><CalendarDays size={17} /><span>Daily</span></button>
          <button className={`nav-item ${view === "limits" ? "active" : ""}`} onClick={() => setView("limits")}><Gauge size={17} /><span>Limits</span></button>
          <button className={`nav-item ${view === "sessions" ? "active" : ""}`} onClick={() => setView("sessions")}><Clock size={17} /><span>Sessions</span></button>
          <button className={`nav-item ${view === "developers" ? "active" : ""}`} onClick={() => setView("developers")}><Users size={17} /><span>Users</span></button>
          <button className={`nav-item ${view === "devices" ? "active" : ""}`} onClick={() => setView("devices")}><Laptop size={17} /><span>Devices</span></button>
          <button className={`nav-item ${view === "reports" ? "active" : ""}`} onClick={() => setView("reports")}><FileBarChart size={17} /><span>Reports</span></button>
        </div>
        <div className="sidebar-bottom">
          <div className="upgrade-card privacy-card"><ShieldCheck size={17} /><b>Prompt reports enabled</b><p>Prompt text is visible to admins and retained for 30 days. Avoid sharing secrets.</p></div>
          <div className="profile-row"><button className="logout-button" onClick={logout} disabled={loggingOut} title="Sign out"><LogOut size={15} /><span>{loggingOut ? "Signing out…" : "Sign out"}</span></button></div>
          <div className="sidebar-credit">Designed and developed by <strong>Akash Desani</strong></div>
        </div>
      </aside>

      <main className="main">
        <header className="topbar"><div className="breadcrumbs"><span>Workspace</span><span className="slash">/</span><b>{view === "overview" ? "Overview" : view === "daily" ? "Daily" : view === "limits" ? "Limits" : view === "sessions" ? "Sessions" : view === "developers" ? "Users" : view === "devices" ? "Devices" : "Reports"}</b></div><div className="top-actions"><span className={`connection-indicator ${data?.summary.activeToday ? "connected" : "waiting"}`}><i />{data?.summary.activeToday ? "Telemetry received today" : "Waiting for telemetry"}</span><button className="icon-button" onClick={() => saveTheme(theme === "dark" ? "light" : "dark")} title={`Switch to ${theme === "dark" ? "light" : "dark"} mode`} aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} mode`} aria-pressed={theme === "light"}>{theme === "dark" ? <Sun size={15} /> : <Moon size={15} />}</button><button className="icon-button" onClick={() => void load()} disabled={loading} title="Refresh data" aria-label="Refresh data"><RefreshCw size={15} /></button></div></header>
        <div className="content">
          {error && <Notice title="Could not load live data" message={error} />}
          {view === "overview" ? (
            <Overview
              data={data}
              chartData={chartData}
              loading={loading}
              onOpenReports={() => setView("reports")}
            />
          ) : view === "daily" ? (
            <DailyReport />
          ) : view === "limits" ? (
            <LimitsReport />
          ) : view === "sessions" ? (
            <SessionsReport />
          ) : view === "reports" ? (
            <UsageReports
              data={data}
              rangePreset={rangePreset}
              dateFilter={dateFilter}
              developerFilter={developerFilter}
              modelFilter={modelFilter}
              projectFilter={projectFilter}
              sessionFilter={sessionFilter}
              sessionInput={sessionInput}
              developers={adminDevelopers}
              onPresetChange={(value) => {
                setRangePreset(value);
                if (value === "custom") return;
                setDateFilter(dateRange(Number(value)));
                setLoading(true);
              }}
              onDateChange={(key, value) => {
                if (!value) return;
                setRangePreset("custom");
                setDateFilter((current) => key === "from"
                  ? { from: value, to: value > current.to ? value : current.to }
                  : { from: value < current.from ? value : current.from, to: value });
                setLoading(true);
              }}
              onDeveloperChange={(value) => { setDeveloperFilter(value); setLoading(true); }}
              onModelChange={(value) => { setModelFilter(value); setLoading(true); }}
              onProjectChange={(value) => { setProjectFilter(value); setLoading(true); }}
              onSessionInputChange={setSessionInput}
              onExport={exportCsv}
              loading={loading}
            />
          ) : (
            <TeamManagement
              view={view}
              developers={adminDevelopers}
              enrollment={enrollment}
              setEnrollment={setEnrollment}
              onRefresh={load}
              copied={copied}
              setCopied={setCopied}
              onManageDevices={() => setView("devices")}
            />
          )}
          <footer className="footer">
            <span><ShieldCheck size={14} /> Claude Code OpenTelemetry · prompt text retained for 30 days</span>
            <span>Session time is activity context, not a productivity score.</span>
          </footer>
        </div>
      </main>
    </div>
  );
}

function Overview({
  data,
  chartData,
  loading,
  onOpenReports,
}: {
  data: DashboardPayload | null;
  chartData: { day: string; tokens: number; api_equivalent_cost: number; requests: number; prompts: number }[];
  loading: boolean;
  onOpenReports: () => void;
}) {
  const summary = data?.summary;
  const rangeLabel = data ? `${data.from} – ${data.to}` : "Selected range";
  return (
    <>
      <div className="page-heading">
        <div><div className="eyebrow"><span className="pulse-dot" /> CLAUDE CODE TELEMETRY</div><h1>Team usage overview</h1><p>At-a-glance activity, usage trends, projects, and recent sessions.</p></div>
        <button className="secondary-button" onClick={onOpenReports}><FileBarChart size={14} /> View detailed reports</button>
      </div>

      <div className="stats-grid">
        <StatCard title="Developers reporting" value={numberFormat.format(summary?.developers ?? 0)} subtitle={`${numberFormat.format(summary?.activeToday ?? 0)} active today`} icon={<Users size={17} />} />
        <StatCard title="Claude sessions" value={numberFormat.format(summary?.sessions ?? 0)} subtitle={rangeLabel} icon={<Laptop size={17} />} />
        <StatCard title="API requests" value={numberFormat.format(summary?.requests ?? 0)} subtitle={rangeLabel} icon={<Activity size={17} />} />
        <StatCard title="User prompts" value={numberFormat.format(summary?.prompts ?? 0)} subtitle="details in Reports · retained 30 days" icon={<Bot size={17} />} />
        <StatCard title="Tokens used" value={compact(summary?.tokens ?? 0)} subtitle="input, output & cache" icon={<Zap size={17} />} />
        <StatCard title="API-equivalent cost" value={moneyFormat.format(summary?.apiEquivalentCost ?? 0)} subtitle="not the shared seat invoice" icon={<Wallet size={17} />} />
        <StatCard title="Claude active time" value={formattedActiveTime(summary?.activeTimeSeconds ?? 0)} subtitle="excludes idle time; not productivity" icon={<Activity size={17} />} />
        <StatCard title="Commits" value={numberFormat.format(summary?.commits ?? 0)} subtitle="reported by Claude Code" icon={<BriefcaseBusiness size={17} />} />
        <StatCard title="Pull requests" value={numberFormat.format(summary?.pullRequests ?? 0)} subtitle="created through Claude Code" icon={<GitPullRequest size={17} />} />
      </div>

      <div className="charts-grid">
        <section className="panel usage-panel">
          <div className="panel-heading"><div><h2>Usage trend</h2><p>Token volume by day</p></div><span className="chart-label"><i className="legend-dot purple" /> Tokens</span></div>
          <div className="chart-wrap">
            {chartData.length ? <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={chartData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <defs><linearGradient id="tokenFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#8065ff" stopOpacity={0.3} /><stop offset="100%" stopColor="#8065ff" stopOpacity={0} /></linearGradient></defs>
                <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 5" vertical={false} />
                <XAxis dataKey="day" axisLine={false} tickLine={false} tick={{ fill: "var(--chart-tick)", fontSize: 11 }} />
                <YAxis axisLine={false} tickLine={false} tick={{ fill: "var(--chart-tick)", fontSize: 11 }} width={52} tickFormatter={compact} />
                <Tooltip contentStyle={{ background: "var(--chart-tooltip-bg)", border: "1px solid var(--chart-tooltip-border)", borderRadius: 10, color: "var(--chart-tooltip-text)" }} formatter={(value) => [numberFormat.format(Number(value)), "Tokens"]} />
                <Area type="monotone" dataKey="tokens" stroke="#8b72ff" strokeWidth={2.5} fill="url(#tokenFill)" />
              </AreaChart>
            </ResponsiveContainer> : <EmptyState loading={loading} message="No Claude Code telemetry received for this date range." />}
          </div>
          <p className="chart-footnote">Token totals include uncached input, output, cache reads and cache creation.</p>
        </section>

        <section className="panel model-panel">
          <div className="panel-heading"><div><h2>Model usage</h2><p>Tokens reported by Claude Code</p></div><Bot size={17} className="muted-icon" /></div>
          <div className="model-list">
            {(data?.models ?? []).map((model, index) => {
              const total = data?.models.reduce((sum, item) => sum + item.tokens, 0) ?? 0;
              const pct = total ? (model.tokens / total) * 100 : 0;
              const color = ["#8b72ff", "#33c5a7", "#f6b94a", "#4c9cf4"][index % 4];
              return <div className="model-row" key={model.model}>
                <div className="model-meta"><span className="model-color" style={{ background: color }} /><span>{model.model}</span><b>{Math.round(pct)}%</b></div>
                <div className="progress"><span style={{ width: `${pct}%`, background: color }} /></div>
                <div className="model-foot"><span>{compact(model.tokens)} tokens</span><span>{numberFormat.format(model.tokens)}</span></div>
              </div>;
            })}
            {!data?.models.length && <EmptyState loading={loading} message="Model breakdown appears after telemetry arrives." />}
          </div>
        </section>
      </div>

      <div className="charts-grid lower-grid">
        <section className="panel developer-panel">
          <div className="panel-heading"><div><h2>Project usage</h2><p>Repository identity only; no source code is collected</p></div></div>
          <div className="table-scroll"><table><thead><tr><th>PROJECT</th><th>DEVELOPERS</th><th>SESSIONS</th><th>REQUESTS</th><th>TOKENS</th></tr></thead>
            <tbody>{(data?.projects ?? []).map((project) => <tr key={project.project}><td><span className="project-pill"><BriefcaseBusiness size={12} />{project.project}</span></td><td>{project.developers}</td><td>{project.sessions}</td><td>{numberFormat.format(project.requests)}</td><td className="token-cell">{compact(project.tokens)}</td></tr>)}</tbody>
          </table>{!data?.projects.length && <EmptyState loading={loading} message="Enable repository metadata in each developer's Claude Code settings." />}</div>
        </section>
        <section className="panel developer-panel">
          <div className="panel-heading"><div><h2>Recent sessions</h2><p>Unique Claude Code session identifiers</p></div></div>
          <div className="recent-sessions">{(data?.sessions ?? []).slice(0, 6).map((session) => <div className="recent-session" key={`${session.session_id}-${session.developer}`}>
            <div className="session-dot" /><div className="recent-session-main"><b>{session.developer}</b><small>{session.project ?? "Project not reported"} · {session.model ?? "Model not reported"}</small></div><div className="recent-session-metrics"><b>{compact(session.tokens)}</b><small>tokens</small></div>
          </div>)}
          {!data?.sessions.length && <EmptyState loading={loading} message="Sessions will appear after the first Claude Code run." />}</div>
        </section>
      </div>
    </>
  );
}

function UsageReports({
  data,
  rangePreset,
  dateFilter,
  developerFilter,
  modelFilter,
  projectFilter,
  sessionFilter,
  sessionInput,
  developers,
  onPresetChange,
  onDateChange,
  onDeveloperChange,
  onModelChange,
  onProjectChange,
  onSessionInputChange,
  onExport,
  loading,
}: {
  data: DashboardPayload | null;
  rangePreset: string;
  dateFilter: { from: string; to: string };
  developerFilter: string;
  modelFilter: string;
  projectFilter: string;
  sessionFilter: string;
  sessionInput: string;
  developers: AdminDeveloper[];
  onPresetChange: (value: string) => void;
  onDateChange: (key: "from" | "to", value: string) => void;
  onDeveloperChange: (value: string) => void;
  onModelChange: (value: string) => void;
  onProjectChange: (value: string) => void;
  onSessionInputChange: (value: string) => void;
  onExport: () => void;
  loading: boolean;
}) {
  const rangeLabel = `${dateFilter.from} – ${dateFilter.to}`;
  return (
    <>
      <div className="page-heading report-page-heading">
        <div><div className="eyebrow"><span className="pulse-dot" /> ANALYTICS & EXPORTS</div><h1>Usage reports</h1><p>Detailed user, daily, model, and prompt activity for the selected filters.</p></div>
        <div className="heading-actions report-filters">
          <select aria-label="Quick reporting range" value={rangePreset} onChange={(event) => onPresetChange(event.target.value)}><option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option><option value="custom">Custom range</option></select>
          <DateRangePicker
            className="compact-date-range"
            from={dateFilter.from}
            to={dateFilter.to}
            maxDate={new Date().toISOString().slice(0, 10)}
            onChange={(field, value) => onDateChange(field, value)}
          />
          <select aria-label="Filter by developer" value={developerFilter} onChange={(event) => onDeveloperChange(event.target.value)}><option value="">All developers</option>{developers.map((developer) => <option key={developer.id} value={developer.id}>{developer.name}</option>)}</select>
          <select aria-label="Filter by model" value={modelFilter} onChange={(event) => onModelChange(event.target.value)}><option value="">All models</option>{(data?.modelOptions ?? []).map((model) => <option key={model} value={model}>{model}</option>)}</select>
          <select aria-label="Filter by project" value={projectFilter} onChange={(event) => onProjectChange(event.target.value)}><option value="">All projects</option>{(data?.projectOptions ?? []).map((project) => <option key={project} value={project}>{project}</option>)}</select>
          <input aria-label="Filter by session ID" className="session-filter-input" type="search" placeholder="Session ID" value={sessionInput} onChange={(event) => onSessionInputChange(event.target.value)} />
          <button className="primary-button" onClick={onExport} disabled={!data?.daily.length}><Download size={15} /> Export usage CSV</button>
        </div>
      </div>
      <section className="panel developer-panel">
        <div className="panel-heading"><div><h2>Developer activity</h2><p>Usage attributed to each enrolled developer</p></div><span className="table-caption">{rangeLabel}</span></div>
        <div className="table-scroll"><table><thead><tr><th>DEVELOPER</th><th>SESSIONS</th><th>REQUESTS</th><th>PROMPTS</th><th>INPUT</th><th>OUTPUT</th><th>CACHE READ</th><th>CACHE CREATE</th><th>TOKENS</th><th>ACTIVE TIME</th><th>COMMITS / PRS</th><th>API-EQUIV.</th><th>LAST TELEMETRY</th></tr></thead>
          <tbody>{(data?.developers ?? []).map((developer) => <tr key={developer.id}>
            <td><div className="developer-cell"><div className="avatar" style={{ background: developer.active ? "#55468d" : "#363945" }}>{developer.name.slice(0, 2).toUpperCase()}</div><div><b>{developer.name}</b><small>{developer.email ?? "No email"}</small></div></div></td>
            <td>{numberFormat.format(developer.sessions)}</td><td>{numberFormat.format(developer.requests)}</td><td>{numberFormat.format(developer.prompts)}</td>
            <td>{compact(developer.input_tokens)}</td><td>{compact(developer.output_tokens)}</td><td>{compact(developer.cache_read_tokens)}</td><td>{compact(developer.cache_creation_tokens)}</td><td className="token-cell">{compact(developer.tokens)}</td>
            <td>{formattedActiveTime(developer.active_time_seconds)}</td><td>{developer.commits} / {developer.pull_requests}</td>
            <td>{moneyFormat.format(developer.api_equivalent_cost)}</td><td className="muted">{formattedDate(developer.last_active)}</td>
          </tr>)}</tbody>
        </table>{!data?.developers.length && <EmptyState loading={loading} message="Register a developer, then configure Claude Code telemetry to start tracking." />}</div>
      </section>

      <section className="panel developer-panel">
        <div className="panel-heading"><div><h2>Daily developer report</h2><p>Complete user-wise counts and usage detail for each day, including prompt counts only.</p></div><span className="table-caption">{numberFormat.format(data?.daily.length ?? 0)} rows</span></div>
        <div className="table-scroll"><table><thead><tr><th>DATE</th><th>DEVELOPER</th><th>MODELS</th><th>PROJECTS</th><th>SESSIONS</th><th>REQUESTS</th><th>PROMPTS</th><th>TOOL CALLS</th><th>INPUT TOKENS</th><th>OUTPUT TOKENS</th><th>CACHE READ</th><th>CACHE CREATE</th><th>TOTAL TOKENS</th><th>API-EQUIV.</th><th>ACTIVE TIME</th><th>COMMITS</th><th>PULL REQUESTS</th></tr></thead>
          <tbody>{(data?.daily ?? []).map((row) => <tr key={`${row.day}-${row.developer_id}`}>
            <td>{new Date(`${row.day}T00:00:00`).toLocaleDateString()}</td>
            <td><div className="developer-cell"><div className="avatar">{row.developer.slice(0, 2).toUpperCase()}</div><div><b>{row.developer}</b><small>{row.email ?? "No email"}</small></div></div></td>
            <td>{row.models}</td><td>{row.projects}</td>
            <td>{numberFormat.format(row.sessions)}</td><td>{numberFormat.format(row.requests)}</td><td>{numberFormat.format(row.prompts)}</td><td>{numberFormat.format(row.tool_calls)}</td>
            <td>{compact(row.input_tokens)}</td><td>{compact(row.output_tokens)}</td><td>{compact(row.cache_read_tokens)}</td><td>{compact(row.cache_creation_tokens)}</td><td className="token-cell">{compact(row.tokens)}</td>
            <td>{moneyFormat.format(row.api_equivalent_cost)}</td><td>{formattedActiveTime(row.active_time_seconds)}</td><td>{numberFormat.format(row.commits)}</td><td>{numberFormat.format(row.pull_requests)}</td>
          </tr>)}</tbody>
        </table>{!data?.daily.length && <EmptyState loading={loading} message="No daily usage details found for this filter." />}</div>
      </section>

      <section className="panel developer-panel">
        <div className="panel-heading"><div><h2>Model usage by developer</h2><p>Per-user token volume, API-equivalent cost and activity.</p></div></div>
        <div className="table-scroll"><table><thead><tr><th>DEVELOPER</th><th>MODEL</th><th>TOKENS</th><th>API-EQUIV. COST</th><th>REQUESTS</th><th>PROMPTS</th></tr></thead>
          <tbody>{(data?.developerModels ?? []).map((row) => <tr key={`${row.developer_id}-${row.model}`}>
            <td><div className="developer-cell"><div className="avatar">{row.developer.slice(0, 2).toUpperCase()}</div><div><b>{row.developer}</b><small>{row.email ?? "No email"}</small></div></div></td>
            <td>{row.model}</td><td className="token-cell">{compact(row.tokens)}</td><td>{moneyFormat.format(row.api_equivalent_cost)}</td>
            <td>{numberFormat.format(row.requests)}</td><td>{numberFormat.format(row.prompts)}</td>
          </tr>)}</tbody>
        </table>{!data?.developerModels.length && <EmptyState loading={loading} message="No model-level developer activity in this filter." />}</div>
      </section>

      <PromptReport
        key={`${dateFilter.from}-${dateFilter.to}-${developerFilter}-${modelFilter}-${projectFilter}-${sessionFilter}`}
        from={dateFilter.from}
        to={dateFilter.to}
        developerId={developerFilter}
        model={modelFilter}
        project={projectFilter}
        sessionId={sessionFilter}
      />
    </>
  );
}

type PromptReportRow = {
  event_key: string;
  developer_id: string;
  developer: string;
  email: string | null;
  session_id: string | null;
  model: string | null;
  project: string | null;
  prompt_text: string;
  occurred_at: string;
};

type PromptCursor = { occurredAt: string; eventKey: string };
type PromptPage = {
  url: string;
  prompts: PromptReportRow[];
  nextCursor: PromptCursor | null;
  hasMore: boolean;
};

function PromptReport({
  from,
  to,
  developerId,
  model,
  project,
  sessionId,
}: {
  from: string;
  to: string;
  developerId: string;
  model: string;
  project: string;
  sessionId: string;
}) {
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState<PromptPage | null>(null);
  const [errorState, setErrorState] = useState<{ url: string; message: string } | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const reportUrl = useMemo(() => {
    const params = new URLSearchParams({ from, to });
    if (developerId) params.set("developerId", developerId);
    if (model) params.set("model", model);
    if (project) params.set("project", project);
    if (sessionId) params.set("sessionId", sessionId);
    if (search) params.set("q", search);
    return `/api/dashboard/prompts?${params}`;
  }, [from, to, developerId, model, project, sessionId, search]);

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(searchInput.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    let active = true;
    fetch(reportUrl, { cache: "no-store" })
      .then((response) => responseJson<{ prompts: PromptReportRow[]; hasMore: boolean; nextCursor: PromptCursor | null }>(response))
      .then((result) => {
        if (!active) return;
        setPage({ url: reportUrl, ...result });
      })
      .catch((reason: unknown) => {
        if (active) setErrorState({ url: reportUrl, message: reason instanceof Error ? reason.message : "Could not load prompt reports." });
      });
    return () => {
      active = false;
    };
  }, [reportUrl]);

  const currentPage = page?.url === reportUrl ? page : null;
  const error = errorState?.url === reportUrl ? errorState.message : "";
  const loading = !currentPage && !error;

  async function loadMore() {
    if (!currentPage?.nextCursor) return;
    setLoadingMore(true);
    try {
      const params = new URLSearchParams({
        cursorAt: currentPage.nextCursor.occurredAt,
        cursorKey: currentPage.nextCursor.eventKey,
      });
      const result = await responseJson<{ prompts: PromptReportRow[]; hasMore: boolean; nextCursor: PromptCursor | null }>(
        await fetch(`${reportUrl}&${params}`, { cache: "no-store" }),
      );
      setPage((current) => current?.url === reportUrl
        ? { ...result, url: reportUrl, prompts: [...current.prompts, ...result.prompts] }
        : current);
    } catch (reason) {
      setErrorState({ url: reportUrl, message: reason instanceof Error ? reason.message : "Could not load more prompt reports." });
    } finally {
      setLoadingMore(false);
    }
  }

  function exportPrompts() {
    const link = document.createElement("a");
    link.href = `${reportUrl}&format=csv`;
    link.click();
  }

  return (
    <section className="panel developer-panel prompt-report">
      <div className="panel-heading">
        <div><h2>User prompts</h2><p>Actual prompt text from opted-in Claude Code telemetry · retained for 30 days</p></div>
        <div className="prompt-report-actions"><span className="table-caption">{numberFormat.format(currentPage?.prompts.length ?? 0)} loaded</span><button className="secondary-button" onClick={exportPrompts} disabled={!currentPage?.prompts.length}><Download size={14} /> Export prompts CSV</button></div>
      </div>
      <div className="prompt-search"><input type="search" aria-label="Search prompt text" placeholder="Search prompt text…" value={searchInput} onChange={(event) => setSearchInput(event.target.value)} /><small>Search uses all entered terms. Prompt filters also apply to this list and its CSV export.</small></div>
      <p className="prompt-privacy-note">Prompt text may contain sensitive information and is visible to workspace admins. Short reply previews come from the install hook; tool contents and code are not collected.</p>
      {error && <Notice title="Prompt report unavailable" message={error} />}
      <div className="prompt-list">
        {(currentPage?.prompts ?? []).map((prompt) => <article className="prompt-record" key={prompt.event_key}>
          <div className="prompt-record-meta">
            <div className="developer-cell"><div className="avatar">{prompt.developer.slice(0, 2).toUpperCase()}</div><div><b>{prompt.developer}</b><small>{prompt.email ?? "No email"}</small></div></div>
            <span>{formattedDate(prompt.occurred_at)}</span>
            <span>{prompt.model ?? "Model not reported"}</span>
            <span>{prompt.project ?? "Project not reported"}</span>
            <span>Session: {prompt.session_id ?? "Not reported"}</span>
          </div>
          <pre className="prompt-content">{prompt.prompt_text}</pre>
        </article>)}
        {!currentPage?.prompts.length && !error && <EmptyState loading={loading} message="No prompt text matches this filter. Confirm prompt reporting is enabled in the user's Claude Code settings and restart Claude Code." />}
      </div>
      {currentPage?.hasMore && <div className="prompt-load-more"><button className="secondary-button" onClick={() => void loadMore()} disabled={loadingMore}>{loadingMore ? "Loading…" : "Load more prompts"}</button></div>}
    </section>
  );
}

type DailyDeveloper = { id: string; name: string; email: string | null; status: "good" | "attention" | "setup"; setup: string[]; tracked: number | null; vagueShare: number | null; callsPerPrompt: number | null; costPerPrompt: number | null; activeMinutes: number; linesChanged: number; commits: number; prompts: number; sessions: number; tokens: number; cost: number; cacheHit: number | null; flags: string[] };
type DailyPayload = {
  from: string;
  developers: DailyDeveloper[];
  prompts: { eventKey: string; developerId: string; sessionId: string | null; model: string | null; occurredAt: string; prompt: string; response: string | null; cost: number; requests: number; tokens: number }[];
  promptLimit: number;
};

const STATUS_LABEL = { good: "Using well", attention: "Needs tuning", setup: "Setup problem" } as const;
const pct = (value: number | null) => (value === null ? "n/a" : `${Math.round(value * 100)}%`);

function yesterday() {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
}

function DailyReport() {
  const [from, setFrom] = useState(yesterday);
  const [to, setTo] = useState(yesterday);
  const [userId, setUserId] = useState("");
  const [result, setResult] = useState<{ key: string; payload?: DailyPayload; error?: string } | null>(null);
  const key = `${from}|${to}`;

  useEffect(() => {
    let active = true;
    fetch(`/api/dashboard/daily?from=${from}&to=${to}`, { cache: "no-store" })
      .then((response) => responseJson<DailyPayload>(response))
      .then((payload) => { if (active) setResult({ key, payload }); })
      .catch((reason: unknown) => {
        if (active) setResult({ key, error: reason instanceof Error ? reason.message : "Could not load the daily report." });
      });
    return () => { active = false; };
  }, [from, to, key]);

  const current = result?.key === key ? result : null;
  const payload = current?.payload;
  const today = new Date().toISOString().slice(0, 10);
  const visible = payload?.developers.filter((user) => !userId || user.id === userId) ?? [];
  const setDay = (value: string, edit: "from" | "to") => {
    if (!value) return;
    if (edit === "from") { setFrom(value); if (value > to) setTo(value); } else { setTo(value); if (value < from) setFrom(value); }
  };

  return (
    <>
      <div className="page-heading daily-page-heading"><div><div className="eyebrow"><span className="pulse-dot" /> DAILY DIGEST</div><h1>What each user did</h1><p>Per-user activity (UTC days): who uses Claude well, who needs help, and how complete the tracking data is.</p></div></div>
      <div className="daily-filter-toolbar">
        <label className="member-filter-field"><span>Team member</span><span className="member-filter-control"><Users size={15} aria-hidden="true" /><select aria-label="User" value={userId} onChange={(event) => setUserId(event.target.value)}>
            <option value="">All users</option>
            {payload?.developers.map((user) => <option key={user.id} value={user.id}>{user.name}</option>)}
        </select></span></label>
        <DateRangePicker
          from={from}
          to={to}
          maxDate={today}
          onChange={(field, value) => setDay(value, field)}
        />
      </div>
      {current?.error && <Notice title="Daily report unavailable" message={current.error} />}
      {!payload && !current?.error && <EmptyState loading message="" />}
      {payload && !payload.developers.length && <EmptyState loading={false} message="No activity recorded for this period." />}
      {payload && payload.developers.length > 0 && <section className="panel daily-usage-panel">
        <div className="panel-heading"><div><h2>Usage quality and data accuracy</h2><p>Tracked = prompts linked to API calls (higher is more accurate). Select a user name to open their full report.</p></div></div>
        <div className="table-scroll"><table>
          <thead><tr><th>User</th><th>Status</th><th>Prompts</th><th>Tracked</th><th>Calls/prompt</th><th>Cost/prompt</th><th>Cache hit</th><th>Short prompts</th><th>Active</th><th>Lines</th><th>Commits</th><th>Cost</th></tr></thead>
          <tbody>{payload.developers.map((user) => <tr key={user.id}>
            <td><Link className="text-button daily-user-link" href={`/users/${user.id}`} aria-label={`View ${user.name} report`}>{user.name}</Link></td>
            <td><span title={[...user.setup, ...user.flags].join(" ")}>{STATUS_LABEL[user.status]}</span></td>
            <td>{numberFormat.format(user.prompts)}</td><td>{pct(user.tracked)}</td>
            <td>{user.callsPerPrompt === null ? "n/a" : user.callsPerPrompt.toFixed(1)}</td>
            <td>{user.costPerPrompt === null ? "n/a" : moneyFormat.format(user.costPerPrompt)}</td>
            <td>{pct(user.cacheHit)}</td><td>{pct(user.vagueShare)}</td>
            <td>{user.activeMinutes}m</td><td>{numberFormat.format(user.linesChanged)}</td><td>{numberFormat.format(user.commits)}</td>
            <td>{moneyFormat.format(user.cost)}</td>
          </tr>)}</tbody>
        </table></div>
      </section>}
      {visible.map((user) => {
        const prompts = (payload?.prompts ?? []).filter((item) => item.developerId === user.id);
        const alerts = [
          ...user.setup.map((note) => `Setup: ${note}`),
          ...user.flags,
        ];
        return (
          <section className="panel daily-user-card" key={user.id}>
            <header className="daily-user-card-header">
              <div className="daily-user-identity">
                <div className="avatar large">{user.name.slice(0, 2).toUpperCase()}</div>
                <div><h2>{user.name}</h2><p>{user.email ?? "No email"}</p></div>
              </div>
              <span className={`daily-status ${user.status}`}>{STATUS_LABEL[user.status]}</span>
            </header>
            <div className="daily-user-metrics">
              <div><span>Prompts</span><strong>{numberFormat.format(user.prompts)}</strong></div>
              <div><span>Sessions</span><strong>{numberFormat.format(user.sessions)}</strong></div>
              <div><span>Tokens</span><strong>{compact(user.tokens)}</strong></div>
              <div><span>API-equivalent cost</span><strong>{moneyFormat.format(user.cost)}</strong></div>
              <div><span>Active time</span><strong>{user.activeMinutes}m</strong></div>
              <div><span>Cache hit</span><strong>{pct(user.cacheHit)}</strong></div>
            </div>
            {alerts.length > 0 && <div className="daily-user-alerts" aria-label="Usage and setup notes">
              {alerts.map((note) => <div className="daily-user-alert" key={note}><CircleAlert size={15} /><span>{note}</span></div>)}
            </div>}
            <div className="daily-prompts-heading"><h3>Recent prompts</h3><span>{prompts.length} shown</span></div>
            <div className="daily-prompt-list">
              {prompts.map((item) => <article className="daily-prompt-card" key={item.eventKey}>
                <div className="daily-prompt-meta">
                  <time dateTime={item.occurredAt}>{new Date(item.occurredAt).toLocaleString()}</time>
                  <span className="daily-prompt-model">{item.model ?? (item.requests ? "Model not reported" : "No API data linked")}</span>
                  <span>{item.requests} calls · {compact(item.tokens)} tokens · {moneyFormat.format(item.cost)}</span>
                </div>
                <div className="daily-prompt-text"><span>Prompt</span><p>{item.prompt}</p></div>
                {item.response && <div className="daily-response-text"><span>Reply preview</span><p>{item.response}</p></div>}
              </article>)}
              {!prompts.length && <div className="empty-state">No prompts recorded for this user in the selected range.</div>}
            </div>
          </section>
        );
      })}
      {payload && payload.prompts.length >= payload.promptLimit && <p className="table-caption">Showing the latest {payload.promptLimit} prompts for this period. Use Reports for the full list.</p>}
    </>
  );
}

function StatCard({ title, value, subtitle, icon }: { title: string; value: string; subtitle: string; icon: ReactNode }) {
  return <div className="stat-card"><div className="stat-top"><span>{title}</span><div className="stat-icon">{icon}</div></div><div className="stat-value">{value}</div><div className="stat-foot"><span>{subtitle}</span></div></div>;
}

function EmptyState({ loading, message }: { loading: boolean; message: string }) {
  return <div className="empty-state">{loading ? "Loading…" : message}</div>;
}

function TeamManagement({
  view,
  developers,
  enrollment,
  setEnrollment,
  onRefresh,
  copied,
  setCopied,
  onManageDevices,
}: {
  view: "developers" | "devices";
  developers: AdminDeveloper[];
  enrollment: Enrollment | null;
  setEnrollment: (enrollment: Enrollment | null) => void;
  onRefresh: () => Promise<void>;
  copied: boolean;
  setCopied: (copied: boolean) => void;
  onManageDevices: () => void;
}) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [deviceName, setDeviceName] = useState("");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");
  const [addingDevice, setAddingDevice] = useState<string | null>(null);
  const [newDeviceName, setNewDeviceName] = useState("");

  async function createDeveloper(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setCreating(true);
    setError("");
    try {
      const created = await responseJson<Enrollment>(await fetch("/api/admin/developers", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name, email, deviceName }),
      }));
      setEnrollment(created);
      setName("");
      setEmail("");
      setDeviceName("");
      await onRefresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not enroll developer.");
    } finally {
      setCreating(false);
    }
  }

  async function createDevice(event: FormEvent<HTMLFormElement>, developerId: string) {
    event.preventDefault();
    setError("");
    try {
      const result = await responseJson<{ device: { id: string; name: string }; token: string }>(
        await fetch(`/api/admin/developers/${developerId}/devices`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ name: newDeviceName }),
        }),
      );
      const developer = developers.find((item) => item.id === developerId);
      setEnrollment({
        developer: { id: developerId, name: developer?.name ?? "Developer", email: developer?.email ?? null },
        device: result.device,
        token: result.token,
      });
      setNewDeviceName("");
      setAddingDevice(null);
      await onRefresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not create device.");
    }
  }

  async function revokeDevice(deviceId: string) {
    if (!window.confirm("Revoke this device? It will stop sending telemetry immediately.")) return;
    setError("");
    try {
      await responseJson(await fetch(`/api/admin/devices/${deviceId}`, { method: "DELETE" }));
      await onRefresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not revoke device.");
    }
  }

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setError("Clipboard access failed. Select and copy the settings manually.");
    }
  }

  const settings = enrollment ? JSON.stringify({
    env: {
      CLAUDE_CODE_ENABLE_TELEMETRY: "1",
      OTEL_METRICS_EXPORTER: "otlp",
      OTEL_LOGS_EXPORTER: "otlp",
      OTEL_EXPORTER_OTLP_PROTOCOL: "http/json",
      OTEL_EXPORTER_OTLP_ENDPOINT: `${window.location.origin}/api/otlp`,
      OTEL_EXPORTER_OTLP_HEADERS: `Authorization=Bearer ${enrollment.token}`,
      OTEL_LOG_USER_PROMPTS: "1",
      OTEL_LOG_ASSISTANT_RESPONSES: "0",
      OTEL_LOG_TOOL_DETAILS: "0",
      OTEL_LOG_TOOL_CONTENT: "0",
      OTEL_METRICS_INCLUDE_ACCOUNT_UUID: "false",
      OTEL_METRICS_INCLUDE_REPOSITORY: "true",
    },
  }, null, 2) : "";

  return (
    <>
      <div className="page-heading"><div><div className="eyebrow"><span className="pulse-dot" /> TEAM ADMINISTRATION</div><h1>{view === "developers" ? "User management" : "Device management"}</h1><p>{view === "developers" ? "Register team members and see their enrollment status." : "Create and revoke device keys for each user's Claude Code profile."}</p></div></div>
      {error && <Notice title="Action failed" message={error} />}

      <div className={`team-grid ${view === "devices" ? "devices-grid" : ""}`}>
        {view === "developers" ? (
          <>
            <section className="panel enrollment-panel">
              <div className="panel-heading"><div><h2>Register a user</h2><p>Enrollment creates a user and their first device key.</p></div><Users size={17} className="muted-icon" /></div>
              <form className="stack-form" onSubmit={createDeveloper}>
                <label>User name<input required maxLength={120} value={name} onChange={(event) => setName(event.target.value)} placeholder="e.g. Alex Patel" /></label>
                <label>Email <span className="optional">(optional)</span><input type="email" maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)} placeholder="alex@company.com" /></label>
                <label>First device / Claude profile<input required maxLength={120} value={deviceName} onChange={(event) => setDeviceName(event.target.value)} placeholder="e.g. Alex's MacBook" /></label>
                <button className="primary-button wide" disabled={creating}>{creating ? "Creating…" : "Create user"}</button>
              </form>
              <div className="privacy-callout"><ShieldCheck size={16} /><span>User prompt text is included in admin reports and retained for 30 days. Short reply previews (first 1000 characters, 30 days) are collected by the install hook; code and tool contents are not. Notify developers before enabling this configuration.</span></div>
            </section>

            <section className="panel enrollment-panel">
              <div className="panel-heading"><div><h2>Registered users</h2><p>Review enrollment and device counts.</p></div><span className="table-caption">{developers.length} users</span></div>
              <div className="member-list">
                {developers.map((developer) => <article className="member-card" key={developer.id}>
                  <div className="member-heading"><div className="developer-cell"><div className="avatar">{developer.name.slice(0, 2).toUpperCase()}</div><div><b>{developer.name}</b><small>{developer.email ?? "Email not set"}</small></div></div><button className="text-button compact-button" onClick={onManageDevices}>Manage devices</button></div>
                  <div className="user-summary"><span>{developer.devices.length} {developer.devices.length === 1 ? "device" : "devices"}</span><span>Added {formattedDate(developer.created_at)}</span></div>
                </article>)}
                {!developers.length && <div className="empty-state">No users registered yet.</div>}
              </div>
            </section>
          </>
        ) : (
          <section className="panel enrollment-panel">
            <div className="panel-heading"><div><h2>Registered devices</h2><p>Add a separate key per device or revoke keys that should no longer send telemetry.</p></div><span className="table-caption">{developers.reduce((count, developer) => count + developer.devices.length, 0)} devices</span></div>
            <div className="member-list">
              {developers.map((developer) => <article className="member-card" key={developer.id}>
                <div className="member-heading"><div className="developer-cell"><div className="avatar">{developer.name.slice(0, 2).toUpperCase()}</div><div><b>{developer.name}</b><small>{developer.email ?? "Email not set"}</small></div></div><button className="text-button compact-button" onClick={() => { setAddingDevice(developer.id); setEnrollment(null); }}>Add device</button></div>
                {addingDevice === developer.id && <form className="inline-device-form" onSubmit={(event) => void createDevice(event, developer.id)}><input required maxLength={120} value={newDeviceName} onChange={(event) => setNewDeviceName(event.target.value)} placeholder="Device name" /><button className="secondary-button">Create key</button></form>}
                {developer.devices.map((device) => <div className="device-row" key={device.id}><Laptop size={14} /><span><b>{device.name}</b><small>{device.revokedAt ? "Revoked" : device.lastSeenAt ? `Last telemetry ${formattedDate(device.lastSeenAt)}` : "Never connected"}</small><small>{device.lastPromptAt ? `Prompt text last received ${formattedDate(device.lastPromptAt)}` : "No prompt text received in 30 days; verify settings and restart Claude Code"}</small></span>{!device.revokedAt && <button className="danger-text" onClick={() => void revokeDevice(device.id)}>Revoke</button>}</div>)}
                {!developer.devices.length && <div className="empty-state">No devices enrolled for this user.</div>}
              </article>)}
              {!developers.length && <div className="empty-state">Register a user before adding devices.</div>}
            </div>
          </section>
        )}
      </div>

      {enrollment && <section className="panel setup-instructions">
        <div className="panel-heading"><div><h2>Configure {enrollment.developer.name} · {enrollment.device.name}</h2><p>Copy this block into the user-level Claude Code settings file, preserving any existing settings.</p></div><button className="secondary-button" onClick={() => void copy(settings)}>{copied ? <Check size={14} /> : <Clipboard size={14} />}{copied ? "Copied" : "Copy settings"}</button></div>
        <ol><li>On each developer’s OS account, open <code>~/.claude/settings.json</code> (Windows: <code>%USERPROFILE%\.claude\settings.json</code>).</li><li>Merge the <code>env</code> block below with the existing JSON. This enables user prompt text reporting; notify the developer and never share one device key across different developers.</li><li>Restart Claude Code, run one session, then check the Overview after a minute.</li></ol>
        <p>Easiest: run this once in the user&apos;s terminal (needs Node.js). It writes the settings and the response hook, then restart Claude Code.</p>
        <pre className="settings-code">{`macOS/Linux:\ncurl -fsSL ${window.location.origin}/api/install | CT_TOKEN=${enrollment.token} node\n\nWindows PowerShell:\n$env:CT_TOKEN="${enrollment.token}"; curl.exe -fsSL ${window.location.origin}/api/install | node`}</pre>
        <p>Or merge the env block manually (usage and prompts only, no reply previews):</p>
        <pre className="settings-code">{settings}</pre>
        <p className="security-note"><CircleAlert size={14} /> This device key is shown once. Treat it as a secret; revoke the device if exposed. Enabling repository metadata requires Claude Code 2.1.269 or newer.</p>
      </section>}

    </>
  );
}

export default function Home() {
  return <App />;
}
