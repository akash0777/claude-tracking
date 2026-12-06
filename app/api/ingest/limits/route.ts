import { NextResponse } from "next/server";
import { z } from "zod";
import { readJsonBody } from "@/lib/http";
import { authenticateDevice } from "@/lib/otlp";
import { execute } from "@/lib/db";

export const runtime = "nodejs";

// Real subscription usage reported by Claude Code's statusline (rate_limits). resetsAt is Unix seconds.
const windowSchema = z.object({
  pct: z.number().min(0).max(100),
  resetsAt: z.number().int().positive().optional(),
}).optional();
const bodySchema = z.object({
  sessionId: z.string().trim().max(200).optional(),
  fiveHour: windowSchema,
  sevenDay: windowSchema,
});

const iso = (seconds?: number) => (seconds ? new Date(seconds * 1000).toISOString() : null);

export async function POST(request: Request) {
  const device = await authenticateDevice(request);
  if (device instanceof NextResponse) return device;

  const body = await readJsonBody(request, 4_096);
  if (!body.ok) return NextResponse.json({ error: body.error }, { status: body.status });
  const parsed = bodySchema.safeParse(body.value);
  if (!parsed.success || (!parsed.data.fiveHour && !parsed.data.sevenDay)) {
    return NextResponse.json({ error: "Invalid limits payload." }, { status: 400 });
  }
  const { sessionId, fiveHour, sevenDay } = parsed.data;

  try {
    await execute(
      `INSERT INTO limit_snapshots (device_id, developer_id, session_id, five_hour_pct, five_hour_resets_at, seven_day_pct, seven_day_resets_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON DUPLICATE KEY UPDATE session_id = VALUES(session_id), five_hour_pct = VALUES(five_hour_pct),
         five_hour_resets_at = VALUES(five_hour_resets_at), seven_day_pct = VALUES(seven_day_pct),
         seven_day_resets_at = VALUES(seven_day_resets_at), updated_at = UTC_TIMESTAMP(3)`,
      [device.id, device.developer_id, sessionId ?? null, fiveHour?.pct ?? null, iso(fiveHour?.resetsAt),
        sevenDay?.pct ?? null, iso(sevenDay?.resetsAt)],
    );
  } catch (error) {
    console.error("Could not persist limit snapshot.", error);
    return NextResponse.json({ error: "Limit storage is temporarily unavailable." }, { status: 503 });
  }
  return new NextResponse("{}", { status: 200, headers: { "content-type": "application/json" } });
}
