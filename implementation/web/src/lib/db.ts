import { Pool, type PoolClient } from "pg";
import { assertDemoDatabaseIsolation, isCloudflareWorkersRuntime, isDemoMode, isProductionRuntime } from "./runtimeEnv.ts";

export const SUPER_ADMIN_MUTATION_LOCK_KEY = "nightlifez:super-admin:mutation-lock";

/**
 * Acquires a transaction-scoped PostgreSQL advisory lock shared by all
 * Super Admin lifecycle mutations (initial bootstrap reconciliation,
 * Super Admin role grant/revocation, and Super Admin suspension).
 */
export async function acquireSuperAdminMutationLock(client: PoolClient): Promise<void> {
  await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [SUPER_ADMIN_MUTATION_LOCK_KEY]);
}

declare global {
  var __nightlifezPool: Pool | undefined;
}

function isLocalDatabaseUrl(url: string): boolean {
  return url.includes("localhost") || url.includes("127.0.0.1");
}

/**
 * node-postgres resolves `ssl` from the connection string's `sslmode` over an
 * explicit `ssl` option (see pg's ConnectionParameters merge), so a URL-level
 * sslmode and an explicit ssl object silently conflict. Stripping sslmode
 * here makes the explicit `ssl` option below the single source of truth.
 */
function withoutSslModeParam(connectionString: string): string {
  const queryIndex = connectionString.indexOf("?");
  if (queryIndex === -1) return connectionString;
  const base = connectionString.slice(0, queryIndex);
  const params = new URLSearchParams(connectionString.slice(queryIndex + 1));
  params.delete("sslmode");
  const rest = params.toString();
  return rest ? `${base}?${rest}` : base;
}

/**
 * Connections per function instance (NLZ_PG_POOL_MAX overrides, 1-20). Not lower than 15 for
 * now: payment approval holds a client in its transaction and takes a second one inside it, so
 * concurrent approvals above `max` starve the pool until connectionTimeoutMillis (8 s). With
 * max 5, tests/phase1-direct-upi-pg.test.ts's concurrent-approval cases all timed out. Lowering
 * this needs that nested acquisition removed first. Cached browsing already keeps most requests
 * off the database, and Neon's pooled ("-pooler") endpoint multiplexes the connections.
 */
export const DEFAULT_POOL_MAX = 15;

export function poolMax(raw: string | undefined = process.env.NLZ_PG_POOL_MAX): number {
  const n = Number.parseInt(raw?.trim() ?? "", 10);
  return Number.isFinite(n) && n >= 1 && n <= 20 ? n : DEFAULT_POOL_MAX;
}

/**
 * True when the URL points at Neon without its pooled endpoint. Only the host is inspected and
 * nothing from the URL is logged.
 */
export function isUnpooledNeonUrl(url: string): boolean {
  try {
    const host = new URL(url.replace(/^postgres(ql)?:/, "http:")).hostname.toLowerCase();
    return host.endsWith(".neon.tech") && !host.split(".")[0].endsWith("-pooler");
  } catch {
    return false;
  }
}

/**
 * Cloudflare Workers (OpenNext): sockets belong to the request that opened them, so a pool
 * shared across requests fails with "Cannot perform I/O on behalf of a different request".
 * OpenNext exposes the current request's { env, ctx } through this global getter (its
 * AsyncLocalStorage store); outside Workers it is undefined and nothing below changes.
 */
const CLOUDFLARE_CONTEXT = Symbol.for("__cloudflare-context__");
const requestScopedPools = new WeakMap<object, Pool>();

/** Pool size per Workers request: payment approval takes a second client inside its transaction. */
export const WORKERS_REQUEST_POOL_MAX = 3;

function cloudflareRequestScope(): { ctx: object; env: Record<string, unknown> } | null {
  try {
    const store = (globalThis as unknown as Record<symbol, { ctx?: unknown; env?: unknown } | undefined>)[CLOUDFLARE_CONTEXT];
    if (!store || typeof store.ctx !== "object" || store.ctx === null) return null;
    return { ctx: store.ctx, env: (store.env as Record<string, unknown>) ?? {} };
  } catch {
    return null;
  }
}

/**
 * How long the database is awake decides what Neon costs. Every program part notes it at most every
 * 3 minutes, and only when it opens a connection anyway, so the note itself never wakes the database.
 */
let noted = 0;
export function noteAwake(client: { query(sql: string): Promise<unknown> }): void {
  if (Date.now() - noted < 180_000) return;
  noted = Date.now();
  void client.query("INSERT INTO db_awake (start, seen) VALUES (pg_postmaster_start_time(), NOW()) ON CONFLICT (start) DO UPDATE SET seen = NOW()").catch(() => {});
}

function hyperdriveConnectionString(env: Record<string, unknown>): string | null {
  const binding = env.HYPERDRIVE as { connectionString?: unknown } | undefined;
  return typeof binding?.connectionString === "string" && binding.connectionString ? binding.connectionString : null;
}

function requestScopedPool(scope: { ctx: object; env: Record<string, unknown> }, url: string): Pool {
  const existing = requestScopedPools.get(scope.ctx);
  if (existing) return existing;
  // Prefer the Hyperdrive binding: it pools origin connections across requests, so opening
  // per-request connections is cheap. Its local endpoint is not TLS; the origin hop is.
  const hyperdrive = hyperdriveConnectionString(scope.env);
  const isLocal = isLocalDatabaseUrl(url);
  const pool = new Pool(
    hyperdrive
      ? { connectionString: hyperdrive, max: WORKERS_REQUEST_POOL_MAX, connectionTimeoutMillis: 8_000 }
      : {
          connectionString: isLocal ? url : withoutSslModeParam(url),
          max: WORKERS_REQUEST_POOL_MAX,
          connectionTimeoutMillis: 8_000,
          ssl: isLocal ? false : { rejectUnauthorized: true }
        }
  );
  // The runtime closes this request's sockets when it ends; never let that crash the isolate.
  pool.on("error", () => {});
  pool.on("connect", noteAwake);
  requestScopedPools.set(scope.ctx, pool);
  return pool;
}

export function getPool(): Pool | null {
  assertDemoDatabaseIsolation();
  const url = process.env.DATABASE_URL?.trim();
  if (!url) {
    // Workers isolates don't share memory, so the in-memory fallback store would silently
    // split data across isolates: a Workers deployment without a database fails closed.
    if (isCloudflareWorkersRuntime()) {
      throw new Error("DATABASE_URL is required on Cloudflare Workers.");
    }
    if (isProductionRuntime() || isDemoMode()) {
      if (isProductionRuntime()) {
        throw new Error("DATABASE_URL is required in the Production environment.");
      }
      // assertDemoDatabaseIsolation already throws if hosted demo deployment lacks DATABASE_URL
    }
    return null;
  }

  const workersScope = cloudflareRequestScope();
  if (workersScope) return requestScopedPool(workersScope, url);

  if (!globalThis.__nightlifezPool) {
    const isLocal = isLocalDatabaseUrl(url);
    if (isUnpooledNeonUrl(url)) {
      console.warn("[db] DATABASE_URL uses Neon's direct endpoint; use the pooled (-pooler) host.");
    }
    globalThis.__nightlifezPool = new Pool({
      connectionString: isLocal ? url : withoutSslModeParam(url),
      max: poolMax(),
      idleTimeoutMillis: 20_000,
      connectionTimeoutMillis: 8_000,
      ssl: isLocal ? false : { rejectUnauthorized: true }
    });
  }
  return globalThis.__nightlifezPool;
}

export async function resetPoolForTests(): Promise<void> {
  if (globalThis.__nightlifezPool) {
    await globalThis.__nightlifezPool.end().catch(() => {});
    globalThis.__nightlifezPool = undefined;
  }
  globalThis.__nightlifezSchemaBootstrapped = undefined;
}
