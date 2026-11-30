import { createHash, randomBytes, randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { isAdminAuthenticated, originIsSame } from "@/lib/auth";
import { query, transaction } from "@/lib/db";
import { readJsonBody } from "@/lib/http";

export const runtime = "nodejs";

const developerSchema = z.object({
  name: z.string().trim().min(1).max(120),
  email: z.union([z.string().trim().email().max(254), z.literal("")]).optional(),
  deviceName: z.string().trim().min(1).max(120),
});

function isUniqueViolation(error: unknown) {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ER_DUP_ENTRY";
}

export async function GET() {
  if (!(await isAdminAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const [developers, devices] = await Promise.all([
    query(
      `SELECT id, name, email, active, created_at
       FROM developers
       ORDER BY created_at DESC`,
    ),
    query(
      `SELECT v.id, v.developer_id, v.name, v.created_at, v.last_seen_at, v.revoked_at,
              (SELECT max(p.created_at)
               FROM prompt_events p
               WHERE p.device_id = v.id
                 AND p.created_at >= UTC_TIMESTAMP(3) - INTERVAL 30 DAY) AS last_prompt_at
       FROM devices v
       ORDER BY v.created_at DESC`,
    ),
  ]);
  return NextResponse.json({
    developers: developers.map((developer) => ({
      ...developer,
      active: Boolean(developer.active),
      devices: devices
        .filter((device) => device.developer_id === developer.id)
        .map((device) => ({
          id: device.id,
          name: device.name,
          createdAt: device.created_at,
          lastSeenAt: device.last_seen_at,
          lastPromptAt: device.last_prompt_at,
          revokedAt: device.revoked_at,
        })),
    })),
  });
}

export async function POST(request: Request) {
  if (!(await isAdminAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }
  if (!originIsSame(request)) {
    return NextResponse.json({ error: "Cross-origin requests are not allowed." }, { status: 403 });
  }

  const body = await readJsonBody(request);
  if (!body.ok) {
    return NextResponse.json({ error: body.error }, { status: body.status });
  }
  const parsed = developerSchema.safeParse(body.value);
  if (!parsed.success) {
    return NextResponse.json({ error: "Provide a developer name and device name." }, { status: 400 });
  }

  const token = `cp_live_${randomBytes(32).toString("base64url")}`;
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const developerId = randomUUID();
  const deviceId = randomUUID();
  const { name, deviceName } = parsed.data;
  const email = parsed.data.email?.trim() || null;

  try {
    await transaction(async (database) => {
      await database.execute(
        "INSERT INTO developers (id, name, email) VALUES ($1, $2, $3)",
        [developerId, name, email],
      );
      await database.execute(
        "INSERT INTO devices (id, developer_id, name, token_hash) VALUES ($1, $2, $3, $4)",
        [deviceId, developerId, deviceName, tokenHash],
      );
    });

    return NextResponse.json(
      {
        developer: {
          id: developerId,
          name,
          email,
        },
        device: { id: deviceId, name: deviceName },
        token,
      },
      { status: 201 },
    );
  } catch (error) {
    if (isUniqueViolation(error)) {
      return NextResponse.json({ error: "A developer with that email already exists." }, { status: 409 });
    }
    throw error;
  }
}
