import { Pool, type PoolClient } from "pg";
import { assertDemoDatabaseIsolation, isDemoMode, isProductionRuntime } from "./runtimeEnv.ts";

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

export function getPool(): Pool | null {
  assertDemoDatabaseIsolation();
  const url = process.env.DATABASE_URL?.trim();
  if (!url) {
    if (isProductionRuntime() || isDemoMode()) {
      if (isProductionRuntime()) {
        throw new Error("DATABASE_URL is required in the Production environment.");
      }
      // assertDemoDatabaseIsolation already throws if hosted demo deployment lacks DATABASE_URL
    }
    return null;
  }

  if (!globalThis.__nightlifezPool) {
    const isLocal = isLocalDatabaseUrl(url);
    globalThis.__nightlifezPool = new Pool({
      connectionString: isLocal ? url : withoutSslModeParam(url),
      max: 15,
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
