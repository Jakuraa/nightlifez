/**
 * Regression tests for two P0 defects:
 *
 * 1. Demo "This account has been suspended." — demo personas left SUSPENDED by a
 *    production-classified bootstrap were never restored, while the persona
 *    switch reported a hard-coded ACTIVE status.
 * 2. Audit actor shown as "attendee" — routes recorded session.roles[0] as the
 *    actor role, and OTP signup inserts "attendee" before any elevated role.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { resolveGrantingRole, sortRolesByPrivilege } from "../../shared/src/index.ts";
import { assertAuthorized, extractRolesFromAssignments } from "../src/lib/auth.ts";

const a = (role: string, organizationId: string | null = null) =>
  ({ role, organizationId, venueSlug: null, eventId: null }) as const;

test("effective role is the most privileged role, never attendee-first insertion order", () => {
  const roles = extractRolesFromAssignments([a("attendee"), a("platform_super_admin")] as never);
  assert.equal(roles[0], "platform_super_admin");
  assert.deepEqual(sortRolesByPrivilege(["attendee", "promoter_partner", "organiser_owner"]), [
    "organiser_owner",
    "promoter_partner",
    "attendee"
  ]);
  assert.deepEqual(extractRolesFromAssignments([]), ["attendee"]);
});

test("assertAuthorized returns the role that actually granted the permission", () => {
  const session = {
    user: { id: "u1", status: "ACTIVE" },
    assignments: [a("attendee"), a("promoter_partner", "org-b"), a("organiser_owner", "org-a")],
    roles: []
  } as never;
  const ok = assertAuthorized(session, "org:promoters:write", { organizationId: "org-a" });
  assert.equal(ok.ok, true);
  assert.equal(ok.ok && ok.role, "organiser_owner");

  // Out-of-scope: still denied, no role leaks through.
  const denied = assertAuthorized(session, "org:promoters:write", { organizationId: "org-b" });
  assert.equal(denied.ok, false);

  assert.equal(
    resolveGrantingRole([a("attendee"), a("platform_super_admin")] as never, "platform:users:manage"),
    "platform_super_admin"
  );
  assert.equal(resolveGrantingRole([a("attendee")] as never, "platform:users:manage"), null);
});

const TEST_DB_URL = process.env.TEST_DATABASE_URL?.trim();

test(
  "demo personas suspended by a production-classified bootstrap: read-only readiness, explicit audited repair",
  { skip: !TEST_DB_URL ? "Set TEST_DATABASE_URL to an isolated test Postgres DB to run" : false },
  async () => {
    const saved = { ...process.env };
    const { resetPoolForTests, getPool } = await import("../src/lib/db.ts");
    const { ensureSchemaBootstrapped } = await import("../src/lib/bootstrapDb.ts");
    const demo = await import("../src/lib/demoService.ts");
    const { getSessionByToken } = await import("../src/lib/authStore.ts");
    try {
      for (const k of ["VERCEL", "VERCEL_ENV", "NIGHTLIFEZ_REQUIRE_PERSISTENT_DEMO_DB", "NIGHTLIFEZ_DEMO_MODE"]) {
        delete process.env[k];
      }
      process.env.DATABASE_URL = TEST_DB_URL;
      process.env.NIGHTLIFEZ_SESSION_SECRET = "test-session-secret-0123456789";

      // Fresh schema with ACTIVE personas (non-production bootstrap).
      process.env.NIGHTLIFEZ_ENV = "test";
      await resetPoolForTests();
      const pool = getPool()!;
      await pool.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
      await resetPoolForTests();
      await ensureSchemaBootstrapped(getPool()!);

      // Incident: a production-classified process bootstraps the same database.
      process.env.NIGHTLIFEZ_ENV = "production";
      await resetPoolForTests();
      await ensureSchemaBootstrapped(getPool()!);
      const suspended = await getPool()!.query(
        "SELECT COUNT(*)::int AS cnt FROM users WHERE id = 'usr-promoter-partner' AND status = 'SUSPENDED'"
      );
      assert.equal(suspended.rows[0].cnt, 1, "precondition: production bootstrap suspends QA identities");

      // Demo runtime on that (non-production) database.
      process.env.NIGHTLIFEZ_ENV = "test";
      process.env.NIGHTLIFEZ_DEMO_MODE = "true";
      process.env.NIGHTLIFEZ_PRODUCTION_DATABASE_URL = "postgres://prod.example.invalid:5432/prod";
      await resetPoolForTests();

      // Readiness is strictly read-only: it reports the broken state and changes nothing.
      const before = await demo.verifyDemoEnvironmentReadiness();
      assert.equal(before.ready, false);
      assert.match(before.error ?? "", /POST \/api\/demo\/repair/);
      const stillSuspended = await getPool()!.query(
        "SELECT COUNT(*)::int AS cnt FROM users WHERE id = 'usr-promoter-partner' AND status = 'SUSPENDED'"
      );
      assert.equal(stillSuspended.rows[0].cnt, 1, "readiness must not repair");

      // A persona switch neither repairs nor pretends: it refuses the inactive persona.
      await assert.rejects(() => demo.switchDemoPersona("usr-promoter-partner"), /not active/);

      // Only the explicit, operator-authorized repair heals, and it is audited.
      const repaired = await demo.repairDemoEnvironment({ userId: null, email: "demo-operator", role: "system:demo-operator" });
      assert.ok(repaired.restored.includes("usr-promoter-partner"));
      const audit = await getPool()!.query(
        "SELECT COUNT(*)::int AS cnt FROM audit_logs WHERE action = 'DEMO_ENVIRONMENT_REPAIRED'"
      );
      assert.equal(audit.rows[0].cnt, 1);
      // Idempotent: a second repair restores nothing new.
      assert.deepEqual((await demo.repairDemoEnvironment({ userId: null, email: "demo-operator", role: "system:demo-operator" })).restored, []);

      const switched = await demo.switchDemoPersona("usr-promoter-partner");
      assert.equal(switched.session.user?.status, "ACTIVE");
      assert.equal(switched.session.roles[0], "promoter_partner");

      // The server-side session must agree with what the switch reported.
      const resolved = await getSessionByToken(switched.token);
      assert.equal(resolved.user?.id, "usr-promoter-partner");
      assert.equal(resolved.user?.status, "ACTIVE");

      const readiness = await demo.verifyDemoEnvironmentReadiness();
      assert.equal(readiness.ready, true, readiness.error);

      // The suppressed demo catalogue (0 public events on demo.nightlifez.com) is restored.
      const hidden = await getPool()!.query(
        "SELECT COUNT(*)::int AS cnt FROM events WHERE lifecycle_status = 'DRAFT' AND visibility = 'PRIVATE'"
      );
      assert.equal(hidden.rows[0].cnt, 0);
      const live = await getPool()!.query(
        "SELECT COUNT(*)::int AS cnt FROM events WHERE lifecycle_status = 'PUBLISHED' AND visibility = 'PUBLIC'"
      );
      assert.ok(live.rows[0].cnt > 0);

      // Platform QA identities are NOT re-activated by the demo heal.
      const admin = await getPool()!.query("SELECT status FROM users WHERE id = 'usr-super-admin'");
      assert.equal(admin.rows[0].status, "SUSPENDED");
    } finally {
      await resetPoolForTests();
      for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
      Object.assign(process.env, saved);
    }
  }
);

test("demo heal refuses to run outside isolated demo mode", async () => {
  const saved = { ...process.env };
  try {
    delete process.env.NIGHTLIFEZ_DEMO_MODE;
    process.env.NIGHTLIFEZ_ENV = "production";
    const demo = await import("../src/lib/demoService.ts");
    await assert.rejects(() => demo.restoreDemoPersonaAccess(), /restricted to isolated DEMO mode/);
    await assert.rejects(
      () => demo.repairDemoEnvironment({ userId: null, email: "x", role: "system" }),
      /restricted to isolated DEMO mode/
    );
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  }
});
