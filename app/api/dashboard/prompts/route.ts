import { NextResponse } from "next/server";
import type { RowDataPacket } from "mysql2";
import { z } from "zod";
import { isAdminAuthenticated } from "@/lib/auth";
import { query } from "@/lib/db";
import { parseReportFilters, type ReportFilters } from "@/lib/report-filters";

export const runtime = "nodejs";

const searchSchema = z.string().trim().max(200);
const cursorDateSchema = z.string().datetime({ offset: true });
const cursorKeySchema = z.string().regex(/^[a-f\d]{64}$/i);
const PAGE_SIZE = 50;
const EXPORT_BATCH_SIZE = 500;

type PromptCursor = { occurredAt: string; eventKey: string };
type PromptRow = RowDataPacket & {
  event_key: string;
  developer_id: string;
  developer: string;
  email: string | null;
  session_id: string | null;
  model: string | null;
  project: string | null;
  prompt_text: string;
  occurred_at: string | Date;
};

function csvCell(value: unknown) {
  const text = String(value ?? "");
  const safeText = /^[\s]*[=+\-@]/.test(text) ? `'${text}` : text;
  return `"${safeText.replaceAll('"', '""')}"`;
}

function makeFilters(filters: ReportFilters, search: string) {
  const params: (string | number)[] = [filters.from, filters.to];
  const conditions = [
    "p.occurred_at >= $1",
    "p.occurred_at < DATE_ADD($2, INTERVAL 1 DAY)",
  ];
  const addCondition = (value: string | null, clause: (placeholder: string) => string) => {
    if (!value) return;
    params.push(value);
    conditions.push(clause(`$${params.length}`));
  };

  addCondition(filters.developerId, (placeholder) => `p.developer_id = ${placeholder}`);
  addCondition(filters.model, (placeholder) => `p.model = ${placeholder}`);
  addCondition(filters.project, (placeholder) => `p.project = ${placeholder}`);
  addCondition(filters.sessionId, (placeholder) => `p.session_id = ${placeholder}`);
  addCondition(search, (placeholder) => `MATCH(p.prompt_text) AGAINST (${placeholder} IN NATURAL LANGUAGE MODE)`);

  return { params, where: conditions.join(" AND ") };
}

async function loadPromptPage(
  filters: ReturnType<typeof makeFilters>,
  cursor: PromptCursor | null,
  limit: number,
) {
  const params = [...filters.params];
  let cursorCondition = "";
  if (cursor) {
    params.push(cursor.occurredAt);
    const datePlaceholder = `$${params.length}`;
    params.push(cursor.eventKey);
    cursorCondition = ` AND (p.occurred_at < ${datePlaceholder}
                       OR (p.occurred_at = ${datePlaceholder} AND p.event_key < $${params.length}))`;
  }
  params.push(limit);
  const limitPlaceholder = `$${params.length}`;
  return query<PromptRow>(
    `SELECT p.event_key, p.developer_id, d.name AS developer, d.email,
            p.session_id, p.model, p.project, p.prompt_text, p.occurred_at
     FROM prompt_events p
     JOIN developers d ON d.id = p.developer_id
     WHERE ${filters.where}${cursorCondition}
     ORDER BY p.occurred_at DESC, p.event_key DESC
     LIMIT ${limitPlaceholder}`,
    params,
  );
}

function promptCsvStream(filters: ReturnType<typeof makeFilters>) {
  const encoder = new TextEncoder();
  const header = ["Date", "Developer ID", "Developer", "Email", "Session ID", "Model", "Project", "Prompt"];
  let cursor: PromptCursor | null = null;
  let headerSent = false;
  let cancelled = false;

  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        if (!headerSent) {
          controller.enqueue(encoder.encode(`${header.map(csvCell).join(",")}\r\n`));
          headerSent = true;
        }
        if (cancelled) {
          controller.close();
          return;
        }

        const rows = await loadPromptPage(filters, cursor, EXPORT_BATCH_SIZE);
        if (cancelled) return;
        if (!rows.length) {
          controller.close();
          return;
        }

        const csvRows = rows.map((row) => [
          row.occurred_at,
          row.developer_id,
          row.developer,
          row.email,
          row.session_id,
          row.model,
          row.project,
          row.prompt_text,
        ]);
        controller.enqueue(encoder.encode(`${csvRows.map((row) => row.map(csvCell).join(",")).join("\r\n")}\r\n`));
        const last = rows[rows.length - 1];
        cursor = { occurredAt: new Date(last.occurred_at).toISOString(), eventKey: last.event_key };
      } catch (error) {
        console.error("Could not stream prompt report export.", error);
        controller.error(error);
      }
    },
    cancel() {
      cancelled = true;
    },
  });
}

export async function GET(request: Request) {
  if (!(await isAdminAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const url = new URL(request.url);
  const parsedFilters = parseReportFilters(url, true);
  if (!parsedFilters.ok) {
    return NextResponse.json({ error: parsedFilters.error }, { status: 400 });
  }
  const { filters } = parsedFilters;
  const searchResult = searchSchema.safeParse(url.searchParams.get("q") ?? "");
  if (!searchResult.success) {
    return NextResponse.json({ error: "Prompt search must be 200 characters or fewer." }, { status: 400 });
  }

  const format = url.searchParams.get("format");
  if (format && format !== "csv") {
    return NextResponse.json({ error: "Unsupported prompt report format." }, { status: 400 });
  }
  const filterValues = makeFilters(filters, searchResult.data);

  if (format === "csv") {
    return new NextResponse(promptCsvStream(filterValues), {
      headers: {
        "Cache-Control": "no-store",
        "Content-Disposition": `attachment; filename="claude-tracking-prompts-${filters.from}-to-${filters.to}.csv"`,
        "Content-Type": "text/csv; charset=utf-8",
      },
    });
  }

  const cursorAt = url.searchParams.get("cursorAt");
  const cursorKey = url.searchParams.get("cursorKey");
  if ((cursorAt === null) !== (cursorKey === null)) {
    return NextResponse.json({ error: "Invalid prompt report cursor." }, { status: 400 });
  }
  let cursor: PromptCursor | null = null;
  if (cursorAt && cursorKey) {
    const parsedCursorAt = cursorDateSchema.safeParse(cursorAt);
    const parsedCursorKey = cursorKeySchema.safeParse(cursorKey);
    if (!parsedCursorAt.success || !parsedCursorKey.success) {
      return NextResponse.json({ error: "Invalid prompt report cursor." }, { status: 400 });
    }
    cursor = { occurredAt: parsedCursorAt.data, eventKey: parsedCursorKey.data };
  }

  try {
    const rows = await loadPromptPage(filterValues, cursor, PAGE_SIZE + 1);
    const hasMore = rows.length > PAGE_SIZE;
    const prompts = rows.slice(0, PAGE_SIZE);
    const last = prompts[prompts.length - 1];
    return NextResponse.json(
      {
        prompts,
        hasMore,
        nextCursor: hasMore && last
          ? { occurredAt: new Date(last.occurred_at).toISOString(), eventKey: last.event_key }
          : null,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    console.error("Could not load prompt reports.", error);
    return NextResponse.json(
      { error: "Prompt report is temporarily unavailable." },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}
