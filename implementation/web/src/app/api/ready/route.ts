import { NextResponse } from "next/server";
import { getPool } from "@/lib/db";
import { verifyDemoEnvironmentReadiness } from "@/lib/demoService";
import { recordOpsEvent } from "@/lib/opsService";
import { getPaymentReadinessStatus } from "@/lib/paymentOrderService";
import {
  assertDemoDatabaseIsolation,
  getRuntimeEnvironmentLabel,
  isDemoMode,
  isProductionRuntime
} from "@/lib/runtimeEnv";

export async function GET() {
  const envLabel = getRuntimeEnvironmentLabel();
  const demo = isDemoMode();
  const start = Date.now();

  if (demo) {
    try {
      assertDemoDatabaseIsolation();
    } catch (err) {
      return NextResponse.json(
        {
          ready: false,
          environment: envLabel,
          demoMode: true,
          isolated: false,
          error: err instanceof Error ? err.message : "Demo isolation violation"
        },
        { status: 503 }
      );
    }
  }

  const pool = getPool();
  if (!pool) {
    if (isProductionRuntime()) {
      return NextResponse.json(
        { ready: false, environment: envLabel, error: "Production DATABASE_URL not configured." },
        { status: 503 }
      );
    }
    const payments = await getPaymentReadinessStatus();
    return NextResponse.json({
      ready: true,
      environment: envLabel,
      demoMode: demo,
      database: "memory-fallback",
      dbLatencyMs: Date.now() - start,
      payments
    });
  }

  try {
    // Monotonic clock: on the hosted runtime Date.now() returned one identical value for every
    // request (231 ms on 11 cache-busted calls), so it cannot measure the DB hop.
    const queryStart = performance.now();
    await pool.query("SELECT 1");
    const dbMs = performance.now() - queryStart;
    const dbLatencyMs = Math.round(dbMs);
    const totalReadyMs = Date.now() - start;

    const [payments, demoStatus] = await Promise.all([
      getPaymentReadinessStatus(),
      demo ? verifyDemoEnvironmentReadiness() : Promise.resolve(null)
    ]);

    return NextResponse.json({
      ready: demo ? Boolean(demoStatus?.ready) : true,
      environment: envLabel,
      demoMode: demo,
      database: "postgres-connected",
      dbLatencyMs,
      totalReadyMs,
      ...(demoStatus ? { demo: demoStatus } : {}),
      payments
    }, { headers: { "Server-Timing": `db;desc="SELECT 1";dur=${dbMs.toFixed(1)}`, "Cache-Control": "no-store" } });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Database unavailable";
    await recordOpsEvent({
      category: "DB_PRESSURE",
      severity: "CRITICAL",
      message,
      metadata: { environment: envLabel, demoMode: demo }
    });
    return NextResponse.json(
      {
        ready: false,
        environment: envLabel,
        demoMode: demo,
        error: message
      },
      { status: 503 }
    );
  }
}
