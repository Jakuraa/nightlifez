import { NextResponse } from "next/server";
import { getPool } from "@/lib/db";
import { isProductionRuntime } from "@/lib/runtimeEnv";

/**
 * Liveness + database check. When NIGHTLIFEZ_EXPECTED_DATABASE is set (the Cloudflare preview
 * sets it), the connected database's name must match it, or this returns 503: a preview wired
 * to the wrong database is visible at once. The name (never host or credentials) is shown only
 * outside production.
 */
export async function GET() {
  const pool = getPool();
  if (!pool) {
    return NextResponse.json({ ok: true, database: "memory-fallback" });
  }
  try {
    const { rows } = await pool.query<{ name: string }>("SELECT current_database() AS name");
    const name = rows[0]?.name ?? "";
    const expected = process.env.NIGHTLIFEZ_EXPECTED_DATABASE?.trim();
    const identity = expected
      ? { databaseName: isProductionRuntime() ? undefined : name, expectedDatabaseMatches: name === expected }
      : {};
    if (expected && name !== expected) {
      return NextResponse.json({ ok: false, database: "unexpected-database", ...identity }, { status: 503 });
    }
    return NextResponse.json({ ok: true, database: "postgres-connected", ...identity });
  } catch {
    return NextResponse.json({ ok: false, database: "error" }, { status: 500 });
  }
}
