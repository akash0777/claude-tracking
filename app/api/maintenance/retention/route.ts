import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { execute } from "@/lib/db";

export const runtime = "nodejs";
export const maxDuration = 10;
const PROMPT_RETENTION_DAYS = 30;
const BATCH = 10_000;

function isAuthorized(request: Request) {
  const secret = process.env.CRON_SECRET;
  const authorization = request.headers.get("authorization");
  if (!secret || !authorization) return false;

  const expected = Buffer.from(`Bearer ${secret}`);
  const supplied = Buffer.from(authorization);
  return expected.length === supplied.length && timingSafeEqual(expected, supplied);
}

export async function GET(request: Request) {
  if (!process.env.CRON_SECRET) {
    return NextResponse.json({ error: "CRON_SECRET is not configured." }, { status: 503 });
  }
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const retentionDays = Number(process.env.DATA_RETENTION_DAYS ?? 365);
  if (!Number.isInteger(retentionDays) || retentionDays < 30 || retentionDays > 3650) {
    return NextResponse.json(
      { error: "DATA_RETENTION_DAYS must be between 30 and 3650." },
      { status: 503 },
    );
  }

  try {
    const deadline = Date.now() + 8_000;
    // Repeat the capped delete until a short batch (caught up) or the time budget ends.
    const purge = async (table: string, column: string, days: number) => {
      let total = 0;
      while (Date.now() < deadline) {
        const { affectedRows } = await execute(
          `DELETE FROM ${table}
           WHERE ${column} < UTC_TIMESTAMP(3) - INTERVAL $1 DAY
           ORDER BY ${column}
           LIMIT ${BATCH}`,
          [days],
        );
        total += affectedRows;
        if (affectedRows < BATCH) break;
      }
      return total;
    };
    // Sensitive text first, so the 30-day promise wins if the time budget runs out.
    const promptResult = { affectedRows: await purge("prompt_events", "created_at", PROMPT_RETENTION_DAYS) };
    const responseResult = { affectedRows: await purge("response_events", "created_at", PROMPT_RETENTION_DAYS) };
    const result = { affectedRows: await purge("usage_events", "occurred_at", retentionDays) };
    await purge("request_events", "occurred_at", retentionDays);
    await execute(
      "DELETE FROM admin_login_limits WHERE updated_at < UTC_TIMESTAMP(3) - INTERVAL 2 DAY",
    );
    return NextResponse.json({
      deleted: result.affectedRows,
      retentionDays,
      deletedPrompts: promptResult.affectedRows,
      deletedResponses: responseResult.affectedRows,
      promptRetentionDays: PROMPT_RETENTION_DAYS,
    });
  } catch (error) {
    console.error("Could not apply usage-data retention.", error);
    return NextResponse.json({ error: "Retention cleanup failed." }, { status: 503 });
  }
}
