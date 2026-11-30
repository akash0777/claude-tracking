import { NextResponse } from "next/server";
import { authConfigured, isAdminAuthenticated } from "@/lib/auth";
import { databaseConfigured } from "@/lib/db";

export const runtime = "nodejs";

export async function GET() {
  const configured = authConfigured() && databaseConfigured();
  return NextResponse.json({
    configured,
    authenticated: configured && (await isAdminAuthenticated()),
    adminEmail: configured ? process.env.ADMIN_EMAIL : null,
  });
}
