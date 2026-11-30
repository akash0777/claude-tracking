import { createHash, randomBytes, randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { isAdminAuthenticated, originIsSame } from "@/lib/auth";
import { execute, query } from "@/lib/db";
import { readJsonBody } from "@/lib/http";

export const runtime = "nodejs";

const deviceSchema = z.object({
  name: z.string().trim().min(1).max(120),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  if (!(await isAdminAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }
  if (!originIsSame(request)) {
    return NextResponse.json({ error: "Cross-origin requests are not allowed." }, { status: 403 });
  }

  const { id } = await context.params;
  if (!z.string().uuid().safeParse(id).success) {
    return NextResponse.json({ error: "Developer not found." }, { status: 404 });
  }

  const body = await readJsonBody(request);
  if (!body.ok) {
    return NextResponse.json({ error: body.error }, { status: body.status });
  }
  const parsed = deviceSchema.safeParse(body.value);
  if (!parsed.success) {
    return NextResponse.json({ error: "Provide a device name." }, { status: 400 });
  }

  const token = `cp_live_${randomBytes(32).toString("base64url")}`;
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const deviceId = randomUUID();
  await execute(
    `INSERT INTO devices (id, developer_id, name, token_hash)
     SELECT $1, id, $3, $4 FROM developers WHERE id = $2 AND active = true`,
    [deviceId, id, parsed.data.name, tokenHash],
  );
  const [device] = await query(
    "SELECT id, developer_id, name FROM devices WHERE id = $1",
    [deviceId],
  );
  if (!device) {
    return NextResponse.json({ error: "Developer not found or inactive." }, { status: 404 });
  }

  return NextResponse.json(
    { device: { id: device.id, name: device.name }, token },
    { status: 201 },
  );
}
