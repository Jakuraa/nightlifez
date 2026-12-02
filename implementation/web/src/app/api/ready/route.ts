import { NextResponse } from "next/server";
import { ensureSchemaBootstrapped } from "@/lib/bootstrapDb";
import { getPool } from "@/lib/db";
import { getRuntimeEnvironmentLabel, isDemoMode, isProductionRuntime } from "@/lib/runtimeEnv";

export async function GET() {
  const envLabel = getRuntimeEnvironmentLabel();
  const pool = getPool();
  if (!pool) {
    if (isProductionRuntime()) {
      return NextResponse.json(
        { ready: false, environment: envLabel, error: "Production DATABASE_URL not configured." },
        { status: 503 }
      );
    }
    return NextResponse.json({ ready: true, environment: envLabel, demoMode: isDemoMode(), database: "memory-fallback" });
  }
  const start = Date.now();
  try {
    await ensureSchemaBootstrapped(pool);
    await pool.query("SELECT 1");
    return NextResponse.json({
      ready: true,
      environment: envLabel,
      demoMode: isDemoMode(),
      database: "postgres-connected",
      dbLatencyMs: Date.now() - start
    });
  } catch (err) {
    return NextResponse.json(
      { ready: false, environment: envLabel, error: err instanceof Error ? err.message : "Database unavailable" },
      { status: 503 }
    );
  }
}
