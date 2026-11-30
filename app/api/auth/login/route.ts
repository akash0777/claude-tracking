import { NextResponse } from "next/server";
import type { RowDataPacket } from "mysql2";
import { createHmac } from "node:crypto";
import { z } from "zod";
import {
  authConfigured,
  createSessionToken,
  originIsSame,
  SESSION_COOKIE,
  verifyAdminCredentials,
} from "@/lib/auth";
import { execute, query } from "@/lib/db";
import { readJsonBody } from "@/lib/http";

export const runtime = "nodejs";

type LoginAttempt = RowDataPacket & { attempts: number };

const credentialsSchema = z.object({
  email: z.string().email().max(254),
  password: z.string().min(1).max(256),
});

export async function POST(request: Request) {
  if (!originIsSame(request)) {
    return NextResponse.json({ error: "Cross-origin login is not allowed." }, { status: 403 });
  }
  if (!authConfigured()) {
    return NextResponse.json(
      { error: "Set ADMIN_EMAIL, a 16-character ADMIN_PASSWORD, and a 32-character AUTH_SECRET." },
      { status: 503 },
    );
  }

  const body = await readJsonBody(request);
  if (!body.ok) {
    return NextResponse.json({ error: body.error }, { status: body.status });
  }
  const parsed = credentialsSchema.safeParse(body.value);
  if (!parsed.success) {
    return NextResponse.json({ error: "Enter a valid email and password." }, { status: 400 });
  }

  const normalizedEmail = parsed.data.email.trim().toLowerCase();
  const emailHash = createHmac("sha256", process.env.AUTH_SECRET!)
    .update(normalizedEmail)
    .digest("hex");
  await execute(
    `INSERT INTO admin_login_limits (email_hash, window_started_at, attempts, updated_at)
     VALUES ($1, UTC_TIMESTAMP(3), 1, UTC_TIMESTAMP(3))
     ON DUPLICATE KEY UPDATE
       attempts = IF(
         window_started_at < UTC_TIMESTAMP(3) - INTERVAL 15 MINUTE,
         1,
         attempts + 1
       ),
       window_started_at = IF(
         window_started_at < UTC_TIMESTAMP(3) - INTERVAL 15 MINUTE,
         UTC_TIMESTAMP(3),
         window_started_at
       ),
       updated_at = UTC_TIMESTAMP(3)`,
    [emailHash],
  );
  const [attempt] = await query<LoginAttempt>(
    "SELECT attempts FROM admin_login_limits WHERE email_hash = $1",
    [emailHash],
  );
  if (Number(attempt?.attempts ?? 0) > 5) {
    return NextResponse.json(
      { error: "Too many sign-in attempts. Try again in 15 minutes." },
      { status: 429 },
    );
  }

  if (!verifyAdminCredentials(parsed.data.email, parsed.data.password)) {
    return NextResponse.json({ error: "Email or password is incorrect." }, { status: 401 });
  }
  await execute("DELETE FROM admin_login_limits WHERE email_hash = $1", [emailHash]);

  const response = NextResponse.json({ authenticated: true });
  response.cookies.set(SESSION_COOKIE, createSessionToken(parsed.data.email), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/",
    maxAge: 60 * 60 * 8,
  });
  return response;
}
