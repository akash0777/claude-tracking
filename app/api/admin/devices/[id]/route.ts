import { NextResponse } from "next/server";
import { z } from "zod";
import { isAdminAuthenticated, originIsSame } from "@/lib/auth";
import { execute, query } from "@/lib/db";

export const runtime = "nodejs";

export async function DELETE(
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
    return NextResponse.json({ error: "Device not found." }, { status: 404 });
  }

  await execute(
    "UPDATE devices SET revoked_at = COALESCE(revoked_at, UTC_TIMESTAMP(3)) WHERE id = $1",
    [id],
  );
  const [device] = await query("SELECT id FROM devices WHERE id = $1", [id]);
  if (!device) {
    return NextResponse.json({ error: "Device not found." }, { status: 404 });
  }
  return NextResponse.json({ revoked: true });
}
