import { createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { publicOrigin } from "./http";

export const SESSION_COOKIE = "codepulse_admin";
const SESSION_TTL_SECONDS = 60 * 60 * 8;

export function authConfigured() {
  return Boolean(
    process.env.ADMIN_EMAIL &&
      process.env.ADMIN_PASSWORD &&
      process.env.ADMIN_PASSWORD.length >= 16 &&
      process.env.AUTH_SECRET &&
      process.env.AUTH_SECRET.length >= 32,
  );
}

function getSecret() {
  const secret = process.env.AUTH_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error("AUTH_SECRET must contain at least 32 characters.");
  }
  return secret;
}

function sign(payload: string) {
  return createHmac("sha256", getSecret()).update(payload).digest("base64url");
}

export function verifyAdminCredentials(email: string, password: string) {
  const expectedEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const expectedPassword = process.env.ADMIN_PASSWORD;
  if (!expectedEmail || !expectedPassword) return false;

  const normalizedEmail = email.trim().toLowerCase();
  const emailMatches = normalizedEmail === expectedEmail;
  const supplied = Buffer.from(password);
  const expected = Buffer.from(expectedPassword);
  const passwordMatches =
    supplied.length === expected.length && timingSafeEqual(supplied, expected);

  return emailMatches && passwordMatches;
}

export function createSessionToken(email: string) {
  const payload = `${email.trim().toLowerCase()}|${Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS}`;
  return `${Buffer.from(payload).toString("base64url")}.${sign(payload)}`;
}

export function verifySessionToken(token: string | undefined) {
  if (!token) return false;

  const [encodedPayload, signature, extra] = token.split(".");
  if (!encodedPayload || !signature || extra) return false;

  try {
    const payload = Buffer.from(encodedPayload, "base64url").toString();
    const [email, expiry, extraPayload] = payload.split("|");
    if (extraPayload || email !== process.env.ADMIN_EMAIL?.trim().toLowerCase()) return false;
    if (!/^\d+$/.test(expiry) || Number(expiry) <= Math.floor(Date.now() / 1000)) return false;

    const expected = Buffer.from(sign(payload));
    const actual = Buffer.from(signature);
    return expected.length === actual.length && timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

export async function isAdminAuthenticated() {
  const cookieStore = await cookies();
  return verifySessionToken(cookieStore.get(SESSION_COOKIE)?.value);
}

export function originIsSame(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin) return true;

  try {
    return new URL(origin).origin === publicOrigin(request);
  } catch {
    return false;
  }
}
