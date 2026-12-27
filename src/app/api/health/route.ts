import { NextResponse } from "next/server";
import { getPool } from "@/lib/db/pool";

export async function GET() {
  try {
    const start = Date.now();
    await getPool().query("SELECT 1");
    return NextResponse.json({
      status: "ok",
      db: "connected",
      latencyMs: Date.now() - start,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    return NextResponse.json(
      {
        status: "error",
        db: "disconnected",
        error: err instanceof Error ? err.message : "Database unavailable",
      },
      { status: 503 }
    );
  }
}
