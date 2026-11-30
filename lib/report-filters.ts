import { z } from "zod";

const daysSchema = z.coerce.number().int().min(1).max(90).default(7);
const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
});
const developerIdSchema = z.string().uuid();
const modelSchema = z.string().trim().min(1).max(100);
const projectSchema = z.string().trim().min(1).max(120);
const sessionSchema = z.string().trim().min(1).max(200);

export type ReportFilters = {
  from: string;
  to: string;
  days: number;
  developerId: string | null;
  model: string | null;
  project: string | null;
  sessionId: string | null;
};

export type ReportFilterResult =
  | { ok: true; filters: ReportFilters }
  | { ok: false; error: string };

export function parseReportFilters(url: URL, requireDates = false): ReportFilterResult {
  const parsedDays = daysSchema.safeParse(url.searchParams.get("days") ?? undefined);
  if (!parsedDays.success) {
    return { ok: false, error: "Choose a reporting range between 1 and 90 days." };
  }

  const fromParam = url.searchParams.get("from");
  const toParam = url.searchParams.get("to");
  if ((fromParam === null) !== (toParam === null) || (requireDates && fromParam === null)) {
    return { ok: false, error: "Choose both a start and end date." };
  }

  const today = new Date().toISOString().slice(0, 10);
  const defaultFrom = new Date(`${today}T00:00:00.000Z`);
  defaultFrom.setUTCDate(defaultFrom.getUTCDate() - parsedDays.data + 1);
  const from = fromParam ?? defaultFrom.toISOString().slice(0, 10);
  const to = toParam ?? today;
  if (!dateSchema.safeParse(from).success || !dateSchema.safeParse(to).success) {
    return { ok: false, error: "Enter valid start and end dates." };
  }

  const days = (Date.parse(`${to}T00:00:00.000Z`) - Date.parse(`${from}T00:00:00.000Z`)) / 86_400_000 + 1;
  if (days < 1 || days > 366) {
    return { ok: false, error: "Choose a date range of up to 366 days." };
  }

  const developerParam = url.searchParams.get("developerId");
  const developer = developerParam ? developerIdSchema.safeParse(developerParam) : null;
  if (developer && !developer.success) {
    return { ok: false, error: "Choose a valid developer." };
  }

  const modelParam = url.searchParams.get("model");
  const parsedModel = modelParam ? modelSchema.safeParse(modelParam) : null;
  if (parsedModel && !parsedModel.success) {
    return { ok: false, error: "Choose a valid model filter." };
  }

  const projectParam = url.searchParams.get("project");
  const parsedProject = projectParam ? projectSchema.safeParse(projectParam) : null;
  if (parsedProject && !parsedProject.success) {
    return { ok: false, error: "Choose a valid project filter." };
  }

  const sessionParam = url.searchParams.get("sessionId");
  const parsedSession = sessionParam ? sessionSchema.safeParse(sessionParam) : null;
  if (parsedSession && !parsedSession.success) {
    return { ok: false, error: "Enter a session ID up to 200 characters." };
  }

  return {
    ok: true,
    filters: {
      from,
      to,
      days,
      developerId: developer?.success ? developer.data : null,
      model: parsedModel?.success ? parsedModel.data : null,
      project: parsedProject?.success ? parsedProject.data : null,
      sessionId: parsedSession?.success ? parsedSession.data : null,
    },
  };
}
