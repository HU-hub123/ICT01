import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  return NextResponse.json({
    ok: true,
    service: "cognitive-scaffold",
    version: process.env.npm_package_version || "1.0.0",
    time: new Date().toISOString(),
    uptime: Math.round(process.uptime()),
  });
}
