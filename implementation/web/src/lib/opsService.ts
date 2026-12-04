import crypto from "node:crypto";
import { getPool } from "./db.ts";
import { ensureSchemaBootstrapped } from "./bootstrapDb.ts";
import { getMemoryStore } from "./memoryStore.ts";
import { isProductionRuntime } from "./runtimeEnv.ts";

export type OpsCategory =
  | "SERVER_ERROR"
  | "PAYMENT_FAILURE"
  | "WEBHOOK_BACKLOG"
  | "OTP_ERROR"
  | "DB_PRESSURE"
  | "BOOKING_FAILURE"
  | "SCANNER_ERROR"
  | "COMMISSION_ANOMALY";

export async function recordOpsEvent(params: {
  category: OpsCategory;
  severity?: "INFO" | "WARN" | "ERROR" | "CRITICAL";
  message: string;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  const id = `ops_${crypto.randomUUID().slice(0, 12)}`;
  const severity = params.severity ?? "WARN";
  const createdAt = new Date().toISOString();
  const pool = getPool();
  if (!pool) {
    const store = getMemoryStore();
    store.opsEvents.unshift({
      id,
      category: params.category,
      severity,
      message: params.message,
      metadata: params.metadata ?? {},
      createdAt
    });
    if (store.opsEvents.length > 250) store.opsEvents.length = 250;
    return;
  }
  try {
    await ensureSchemaBootstrapped(pool);
    await pool.query(
      `INSERT INTO ops_events (id, category, severity, message, metadata_json, created_at)
       VALUES ($1,$2,$3,$4,$5::jsonb,$6)`,
      [id, params.category, severity, params.message.slice(0, 400), JSON.stringify(params.metadata ?? {}), createdAt]
    );
  } catch {
    // Telemetry must never break primary request flow
  }
}

export async function getOperationalSnapshot(): Promise<{
  healthy: boolean;
  dbConnected: boolean;
  dbLatencyMs: number | null;
  environment: string;
  counts24h: Record<OpsCategory, number>;
  webhookBacklogCount: number;
  pendingUpiCount: number;
  suspiciousCommissionsCount: number;
  recentEvents: { id: string; category: string; severity: string; message: string; createdAt: string }[];
}> {
  const counts24h: Record<OpsCategory, number> = {
    SERVER_ERROR: 0,
    PAYMENT_FAILURE: 0,
    WEBHOOK_BACKLOG: 0,
    OTP_ERROR: 0,
    DB_PRESSURE: 0,
    BOOKING_FAILURE: 0,
    SCANNER_ERROR: 0,
    COMMISSION_ANOMALY: 0
  };
  const envLabel = process.env.NIGHTLIFEZ_DEMO_MODE === "true"
    ? "demo"
    : isProductionRuntime()
    ? "production"
    : "preview";

  const pool = getPool();
  if (!pool) {
    const store = getMemoryStore();
    const cutoff = Date.now() - 24 * 60 * 60 * 1000;
    for (const ev of store.opsEvents) {
      if (new Date(ev.createdAt).getTime() >= cutoff && ev.category in counts24h) {
        counts24h[ev.category as OpsCategory] += 1;
      }
    }
    return {
      healthy: true,
      dbConnected: false,
      dbLatencyMs: null,
      environment: envLabel,
      counts24h,
      webhookBacklogCount: 0,
      pendingUpiCount: store.bookings.filter((b) => b.status === "AWAITING_PAYMENT_VERIFICATION").length,
      suspiciousCommissionsCount: store.promoterCommissions.filter((c) => c.status === "HELD_REVIEW").length,
      recentEvents: store.opsEvents.slice(0, 20)
    };
  }

  const start = Date.now();
  await ensureSchemaBootstrapped(pool);
  await pool.query("SELECT 1");
  const dbLatencyMs = Date.now() - start;

  const [aggRes, recentRes, upiRes, suspRes, whRes] = await Promise.all([
    pool.query(
      `SELECT category, COUNT(*)::int AS cnt FROM ops_events
       WHERE created_at >= NOW() - INTERVAL '24 hours'
       GROUP BY category`
    ),
    pool.query(
      `SELECT id, category, severity, message, created_at FROM ops_events
       ORDER BY created_at DESC LIMIT 20`
    ),
    pool.query(
      `SELECT COUNT(*)::int AS cnt FROM bookings WHERE status = 'AWAITING_PAYMENT_VERIFICATION'`
    ),
    pool.query(
      `SELECT COUNT(*)::int AS cnt FROM promoter_commissions WHERE status = 'HELD_REVIEW'`
    ),
    pool.query(
      `SELECT COUNT(*)::int AS cnt FROM payment_orders
       WHERE status = 'PENDING' AND created_at < NOW() - INTERVAL '15 minutes'`
    )
  ]);

  for (const r of aggRes.rows) {
    const cat = String(r.category);
    if (cat in counts24h) counts24h[cat as OpsCategory] = Number(r.cnt);
  }

  return {
    healthy: dbLatencyMs < 2000,
    dbConnected: true,
    dbLatencyMs,
    environment: envLabel,
    counts24h,
    webhookBacklogCount: Number(whRes.rows[0]?.cnt ?? 0),
    pendingUpiCount: Number(upiRes.rows[0]?.cnt ?? 0),
    suspiciousCommissionsCount: Number(suspRes.rows[0]?.cnt ?? 0),
    recentEvents: recentRes.rows.map((r) => ({
      id: String(r.id),
      category: String(r.category),
      severity: String(r.severity),
      message: String(r.message),
      createdAt: new Date(String(r.created_at)).toISOString()
    }))
  };
}
