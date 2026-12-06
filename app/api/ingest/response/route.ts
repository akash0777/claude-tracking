import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { readJsonBody } from "@/lib/http";
import { authenticateDevice } from "@/lib/otlp";
import { execute } from "@/lib/db";

export const runtime = "nodejs";

const MAX_RESPONSE_CHARS = 1000;
const bodySchema = z.object({
  sessionId: z.string().trim().min(1).max(200),
  messageId: z.string().trim().max(100).optional(),
  text: z.string().max(20_000),
  occurredAt: z.string().datetime({ offset: true }).optional(),
});

export async function POST(request: Request) {
  const device = await authenticateDevice(request);
  if (device instanceof NextResponse) return device;

  const body = await readJsonBody(request, 65_536);
  if (!body.ok) return NextResponse.json({ error: body.error }, { status: body.status });
  const parsed = bodySchema.safeParse(body.value);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid response payload." }, { status: 400 });
  }

  const text = parsed.data.text.replace(/\u0000/g, "").trim().slice(0, MAX_RESPONSE_CHARS);
  if (!text) return new NextResponse("{}", { status: 200, headers: { "content-type": "application/json" } });

  const occurredAt = parsed.data.occurredAt ?? new Date().toISOString();
  const eventKey = createHash("sha256")
    .update(JSON.stringify([device.id, parsed.data.sessionId, parsed.data.messageId ?? occurredAt]))
    .digest("hex");

  try {
    await execute(
      `INSERT INTO response_events (event_key, developer_id, device_id, session_id, response_text, occurred_at)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON DUPLICATE KEY UPDATE event_key = event_key`,
      [eventKey, device.developer_id, device.id, parsed.data.sessionId, text, occurredAt],
    );
  } catch (error) {
    console.error("Could not persist response summary.", error);
    return NextResponse.json({ error: "Response storage is temporarily unavailable." }, { status: 503 });
  }
  return new NextResponse("{}", { status: 200, headers: { "content-type": "application/json" } });
}
