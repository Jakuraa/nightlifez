/**
 * Workstream C: readiness / health probes are strictly read-only, and demo
 * repair is a separate, explicit, demo-only, operator-authorized operation.
 *
 * Incident (2026-12-07): GET /api/ready on a demo-project Preview ran the demo
 * heal (persona re-activation + seeding) against the shared live demo database.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { matchesDemoOperatorSecret } from "../src/lib/demoOperatorAuth.ts";

const stripComments = (code: string) => code.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const src = (rel: string) => stripComments(readFileSync(new URL(`../src/${rel}`, import.meta.url), "utf8"));
const MUTATORS = /ensureSchemaBootstrapped|restoreDemoPersonaAccess|seedRealisticDemoData|repairDemoEnvironment|resetDemo|INSERT |UPDATE |DELETE /;

test("probe routes (/api/ready, /api/health, /api/demo/status) reference no mutating operation", () => {
  for (const route of ["app/api/ready/route.ts", "app/api/health/route.ts", "app/api/demo/status/route.ts"]) {
    assert.doesNotMatch(src(route), MUTATORS, `${route} must stay read-only`);
  }
  // The readiness service it calls must not repair or seed either.
  const demo = src("lib/demoService.ts");
  const start = demo.indexOf("export async function verifyDemoEnvironmentReadiness(");
  const end = demo.indexOf("export async function switchDemoPersona(");
  assert.ok(start > 0 && end > start);
  assert.doesNotMatch(demo.slice(start, end), MUTATORS);
  const sw = demo.slice(end, demo.indexOf("\n}\n", end));
  assert.doesNotMatch(sw, /restoreDemoPersonaAccess|repairDemoEnvironment/, "persona switch must not repair");
});

test("demo repair route is demo-only and operator-authorized", () => {
  const route = src("app/api/demo/repair/route.ts");
  assert.match(route, /isProductionRuntime\(\) \|\| !isDemoMode\(\)/);
  assert.match(route, /matchesDemoOperatorSecret\(request\)/);
  assert.match(route, /platform_super_admin/);
  assert.match(route, /export async function POST/);
  assert.doesNotMatch(route, /export async function GET/, "repair must never be reachable by a GET probe");
});

test("operator secret: unset/short never matches; constant-time exact match only", () => {
  const saved = process.env.NIGHTLIFEZ_DEMO_RESET_SECRET;
  try {
    const req = (h: Record<string, string>) => new Request("https://demo.test/api/demo/repair", { method: "POST", headers: h });
    delete process.env.NIGHTLIFEZ_DEMO_RESET_SECRET;
    assert.equal(matchesDemoOperatorSecret(req({ "x-demo-reset-secret": "" })), false);
    process.env.NIGHTLIFEZ_DEMO_RESET_SECRET = "short";
    assert.equal(matchesDemoOperatorSecret(req({ "x-demo-reset-secret": "short" })), false);
    process.env.NIGHTLIFEZ_DEMO_RESET_SECRET = "operator-secret-0123456789";
    assert.equal(matchesDemoOperatorSecret(req({ "x-demo-reset-secret": "operator-secret-0123456789" })), true);
    assert.equal(matchesDemoOperatorSecret(req({ authorization: "Bearer operator-secret-0123456789" })), true);
    assert.equal(matchesDemoOperatorSecret(req({ "x-demo-reset-secret": "operator-secret-012345678X" })), false);
    assert.equal(matchesDemoOperatorSecret(req({})), false);
  } finally {
    if (saved === undefined) delete process.env.NIGHTLIFEZ_DEMO_RESET_SECRET;
    else process.env.NIGHTLIFEZ_DEMO_RESET_SECRET = saved;
  }
});

const TEST_DB_URL = process.env.TEST_DATABASE_URL?.trim();

test(
  "Postgres: readiness changes zero rows in demo and production configs; repair refuses production",
  { skip: !TEST_DB_URL ? "Set TEST_DATABASE_URL to an isolated test Postgres DB to run" : false },
  async () => {
    const saved = { ...process.env };
    const { resetPoolForTests, getPool } = await import("../src/lib/db.ts");
    const { ensureSchemaBootstrapped } = await import("../src/lib/bootstrapDb.ts");
    const demo = await import("../src/lib/demoService.ts");
    const snapshot = async () => {
      const r = await getPool()!.query(`
        SELECT
          (SELECT md5(string_agg(id || ':' || status, ',' ORDER BY id)) FROM users) AS users,
          (SELECT md5(string_agg(id || ':' || lifecycle_status || ':' || visibility, ',' ORDER BY id)) FROM events) AS events,
          (SELECT COUNT(*) FROM audit_logs) AS audit,
          (SELECT COUNT(*) FROM role_assignments) AS roles,
          (SELECT COUNT(*) FROM bookings) AS bookings,
          (SELECT COUNT(*) FROM schema_migrations) AS migrations`);
      return JSON.stringify(r.rows[0]);
    };
    try {
      for (const k of ["VERCEL", "VERCEL_ENV", "NIGHTLIFEZ_REQUIRE_PERSISTENT_DEMO_DB", "NIGHTLIFEZ_DEMO_MODE"]) delete process.env[k];
      process.env.DATABASE_URL = TEST_DB_URL;
      process.env.NIGHTLIFEZ_ENV = "test";
      await resetPoolForTests();
      await getPool()!.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
      await resetPoolForTests();
      await ensureSchemaBootstrapped(getPool()!);
      // Broken demo state: a suspended persona and a hidden catalogue.
      await getPool()!.query("UPDATE users SET status = 'SUSPENDED' WHERE id = 'usr-promoter-partner'");
      await getPool()!.query("UPDATE events SET lifecycle_status = 'DRAFT', visibility = 'PRIVATE'");

      process.env.NIGHTLIFEZ_DEMO_MODE = "true";
      process.env.NIGHTLIFEZ_PRODUCTION_DATABASE_URL = "postgres://prod.example.invalid:5432/prod";
      await resetPoolForTests();
      const before = await snapshot();
      for (let i = 0; i < 3; i++) {
        const r = await demo.verifyDemoEnvironmentReadiness();
        assert.equal(r.ready, false);
        assert.equal(r.demoMode, true);
      }
      assert.equal(await snapshot(), before, "demo readiness must not write");

      const t0 = Date.now();
      await demo.verifyDemoEnvironmentReadiness();
      assert.ok(Date.now() - t0 < 1000, "demo readiness stays fast (no seeding)");

      // Production configuration on the same DB: readiness is a no-op, repair refuses.
      delete process.env.NIGHTLIFEZ_DEMO_MODE;
      process.env.NIGHTLIFEZ_ENV = "production";
      await resetPoolForTests();
      const prod = await demo.verifyDemoEnvironmentReadiness();
      assert.equal(prod.demoMode, false);
      await assert.rejects(
        () => demo.repairDemoEnvironment({ userId: null, email: "x", role: "system" }),
        /restricted to isolated DEMO mode/
      );
      assert.equal(await snapshot(), before, "production readiness/repair attempt must not write");

      // Demo mode pointed at the production database is refused (isolation).
      process.env.NIGHTLIFEZ_ENV = "test";
      process.env.NIGHTLIFEZ_DEMO_MODE = "true";
      process.env.NIGHTLIFEZ_PRODUCTION_DATABASE_URL = TEST_DB_URL;
      await resetPoolForTests();
      await assert.rejects(
        () => demo.repairDemoEnvironment({ userId: null, email: "x", role: "system" }),
        /SECURITY VIOLATION/
      );
      delete process.env.NIGHTLIFEZ_DEMO_MODE;
      delete process.env.NIGHTLIFEZ_PRODUCTION_DATABASE_URL;
      await resetPoolForTests();
      assert.equal(await snapshot(), before, "repair against the production DB URL must not write");
    } finally {
      await resetPoolForTests();
      for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
      Object.assign(process.env, saved);
    }
  }
);
