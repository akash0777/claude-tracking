import { receiveTelemetry } from "@/lib/otlp";

export const runtime = "nodejs";
export const maxDuration = 10;

export async function POST(request: Request) {
  return receiveTelemetry(request, "metrics");
}
