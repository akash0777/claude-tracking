import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { execute } from "@/lib/db";

export const runtime = "nodejs";
export const maxDuration = 10;
const PROMPT_RETENTION_DAYS = 30;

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
    const result = await execute(
      `DELETE FROM usage_events
       WHERE occurred_at < UTC_TIMESTAMP(3) - INTERVAL $1 DAY
       ORDER BY occurred_at
       LIMIT 10000`,
      [retentionDays],
    );
    const promptResult = await execute(
      `DELETE FROM prompt_events
       WHERE created_at < UTC_TIMESTAMP(3) - INTERVAL $1 DAY
       ORDER BY created_at
       LIMIT 10000`,
      [PROMPT_RETENTION_DAYS],
    );
    const responseResult = await execute(
      `DELETE FROM response_events
       WHERE created_at < UTC_TIMESTAMP(3) - INTERVAL $1 DAY
       ORDER BY created_at
       LIMIT 10000`,
      [PROMPT_RETENTION_DAYS],
    );
    await execute(
      `DELETE FROM request_events
       WHERE occurred_at < UTC_TIMESTAMP(3) - INTERVAL $1 DAY
       ORDER BY occurred_at
       LIMIT 10000`,
      [retentionDays],
    );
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
