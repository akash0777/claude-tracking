import { NextResponse } from "next/server";
import { originIsSame, SESSION_COOKIE } from "@/lib/auth";

export async function POST(request: Request) {
  if (!originIsSame(request)) {
    return NextResponse.json({ error: "Cross-origin logout is not allowed." }, { status: 403 });
  }

  const response = NextResponse.json({ authenticated: false });
  response.cookies.set(SESSION_COOKIE, "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/",
    maxAge: 0,
  });
  return response;
}
