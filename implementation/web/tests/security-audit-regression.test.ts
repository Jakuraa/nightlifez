/**
 * Regressions for the Dec 2026 API authorization audit.
 *  F1 GET /api/notifications served every notification row to anonymous callers
 *     and untargeted organiser rows (buyer names, amounts, UTRs) to any user
 *  F2 suspended users kept privileges on routes calling hasPermission() directly,
 *     and their sessions were never revoked
 *  F3 a record with no organisation passed organizationId: undefined, which
 *     skipped the org check for every organiser of every org
 *  F5 CSV exports allowed spreadsheet formula injection
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";
import { hasPermission } from "../../shared/src/roles.ts";
import { assertAuthorized, hashSessionToken } from "../src/lib/auth.ts";
import { getSessionByToken } from "../src/lib/authStore.ts";
import { csvCell, csvRow } from "../src/lib/csv.ts";
import { getMemoryStore } from "../src/lib/memoryStore.ts";
import { listNotifications, listPlatformNotifications, moderateTarget } from "../src/lib/operationsStore.ts";

function issueSession(userId: string): string {
  const token = crypto.randomBytes(24).toString("hex");
  getMemoryStore().sessions.push({
    id: `ses_t_${crypto.randomBytes(4).toString("hex")}`,
    userId,
    tokenHash: hashSessionToken(token),
    expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    createdAt: new Date().toISOString()
  });
  return token;
}

test("F1: notifications are never served anonymously or across tenants", async () => {
  const store = getMemoryStore();
  const now = new Date().toISOString();
  const base = { kind: "SYSTEM" as const, isRead: false, createdAt: now };
  store.notifications.unshift(
    { ...base, id: "ntf-org-a-utr", userId: null, audience: "ORGANISER", organizationId: "org-a", title: "UPI claim", body: "Asha marked ₹999 paid (Ref: UTR123)" },
    { ...base, id: "ntf-legacy-untagged", userId: null, audience: "ORGANISER", title: "Old claim", body: "Untagged legacy row" },
    { ...base, id: "ntf-guest-user", userId: null, audience: "USER", title: "Payment verified", body: "Guest booking verified" },
    { ...base, id: "ntf-mine", userId: "usr-attendee-demo", audience: "USER", title: "Your ticket", body: "Ticket confirmed" },
    { ...base, id: "ntf-theirs", userId: "usr-someone-else", audience: "USER", title: "Their ticket", body: "Private" },
    { ...base, id: "ntf-bc-user", userId: null, audience: "USER", isBroadcast: true, title: "Welcome", body: "Platform news" },
    { ...base, id: "ntf-bc-org", userId: null, audience: "ORGANISER", isBroadcast: true, title: "Payout schedule", body: "Settlements run Fridays" }
  );
  const ra = (role: string, organizationId: string | null = null, eventId: string | null = null) =>
    ({ role, organizationId, venueSlug: null, eventId }) as never;
  const ids = async (userId: string, assignments: never[]) => (await listNotifications(userId, assignments)).map((n) => n.id);

  assert.deepEqual(await listNotifications(null), [], "anonymous callers get nothing");

  const attendee = await ids("usr-attendee-demo", [ra("attendee")]);
  assert.deepEqual(attendee.sort(), ["ntf-bc-user", "ntf-mine"]);

  const ownerA = await ids("usr-owner-a", [ra("attendee"), ra("organiser_owner", "org-a")]);
  assert.ok(ownerA.includes("ntf-org-a-utr"), "org A team sees its own claim");
  assert.ok(ownerA.includes("ntf-bc-org"), "organiser broadcast reaches organisers");
  assert.ok(!ownerA.includes("ntf-legacy-untagged"), "untagged organiser rows are not guessable per tenant");
  assert.ok(!ownerA.includes("ntf-guest-user"), "guest USER rows are not broadcasts");

  const ownerB = await ids("usr-owner-b", [ra("organiser_owner", "org-b")]);
  assert.ok(!ownerB.includes("ntf-org-a-utr"), "another organisation never sees org A's buyer data");
  assert.ok(ownerB.includes("ntf-bc-org"));

  const eventMgrA = await ids("usr-evt-a", [ra("event_manager", "org-a", "evt-1")]);
  assert.ok(!eventMgrA.includes("ntf-org-a-utr"), "org-wide payment rows stay with org-wide owners/admins");

  // Platform feed (admin overview, already behind platform:kpi:read) keeps full visibility.
  const platform = (await listPlatformNotifications()).map((n) => n.id);
  assert.ok(platform.includes("ntf-org-a-utr") && platform.includes("ntf-legacy-untagged"));
});

test("F2: suspension revokes sessions and a suspended principal holds no privileges", async () => {
  const supportToken = issueSession("usr-support-agent");
  const before = await getSessionByToken(supportToken);
  assert.ok(hasPermission(before.assignments, "platform:refunds:operate") || before.assignments.length > 0);

  await moderateTarget(
    { targetType: "user", targetId: "usr-support-agent", decision: "SUSPEND" },
    { id: "usr-super-admin", email: "admin@nightlifez.test", role: "platform_super_admin" }
  );

  const after = await getSessionByToken(supportToken);
  assert.equal(after.user, null, "existing sessions are revoked on suspension");

  // Even a session that survives (e.g. created concurrently) carries no privileges.
  const lateToken = issueSession("usr-support-agent");
  const late = await getSessionByToken(lateToken);
  assert.equal(late.user?.status, "SUSPENDED", "identity kept so the UI can explain the suspension");
  assert.deepEqual(late.assignments, []);
  assert.equal(hasPermission(late.assignments, "platform:refunds:operate"), false);
  assert.equal(hasPermission(late.assignments, "platform:bookings:support"), false);
  const denied = assertAuthorized(late, "platform:bookings:support");
  assert.equal(denied.ok, false);

  await moderateTarget(
    { targetType: "user", targetId: "usr-support-agent", decision: "ACTIVATE" },
    { id: "usr-super-admin", email: "admin@nightlifez.test", role: "platform_super_admin" }
  );
  const restored = await getSessionByToken(issueSession("usr-support-agent"));
  assert.ok(restored.assignments.length > 0, "re-activation restores role assignments");
});

test("F3: a record with no organisation fails closed for organisers of other orgs", () => {
  const otherOrgOwner = [{ role: "organiser_owner", organizationId: "org-other", venueSlug: null, eventId: null }] as const;
  const platform = [{ role: "platform_super_admin", organizationId: null, venueSlug: null, eventId: null }] as const;
  // Old routes passed `organizationId: undefined` for org-less records: any organiser passed.
  assert.equal(hasPermission(otherOrgOwner as never, "org:payments:manage", { organizationId: undefined }), true);
  // Fixed routes pass null: only platform roles pass.
  assert.equal(hasPermission(otherOrgOwner as never, "org:payments:manage", { organizationId: null }), false);
  assert.equal(hasPermission(platform as never, "platform:bookings:support", { organizationId: null }), true);
});

test("F5: CSV cells neutralise spreadsheet formulas but keep phone numbers", () => {
  assert.equal(csvCell("=HYPERLINK(\"http://x\",\"y\")"), "\"'=HYPERLINK(\"\"http://x\"\",\"\"y\"\")\"");
  assert.equal(csvCell("@SUM(A1)"), "\"'@SUM(A1)\"");
  assert.equal(csvCell("-2+3"), "\"'-2+3\"");
  assert.equal(csvCell("+cmd|' /C calc'!A0"), "\"'+cmd|' /C calc'!A0\"");
  assert.equal(csvCell("+91 98765 43210"), "\"+91 98765 43210\"");
  assert.equal(csvCell("+919876543210"), "\"+919876543210\"");
  assert.equal(csvCell("Asha Rao"), "\"Asha Rao\"");
  assert.equal(csvCell(null), "\"\"");
  assert.equal(csvRow(["a", 1, "=1"]), "\"a\",\"1\",\"'=1\"");
});

const TEST_DB_URL = process.env.TEST_DATABASE_URL?.trim();

test(
  "F1 (Postgres): tenant-scoped notification SQL on a freshly migrated schema",
  { skip: !TEST_DB_URL ? "Set TEST_DATABASE_URL to an isolated test Postgres DB to run" : false },
  async () => {
    const saved = { ...process.env };
    const { resetPoolForTests, getPool } = await import("../src/lib/db.ts");
    const { ensureSchemaBootstrapped } = await import("../src/lib/bootstrapDb.ts");
    try {
      delete process.env.NIGHTLIFEZ_DEMO_MODE;
      process.env.NIGHTLIFEZ_ENV = "test";
      process.env.DATABASE_URL = TEST_DB_URL;
      await resetPoolForTests();
      await getPool()!.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
      await resetPoolForTests();
      const pool = getPool()!;
      await ensureSchemaBootstrapped(pool);
      await pool.query(
        `INSERT INTO notifications (id, user_id, audience, title, body, kind, organization_id, is_broadcast) VALUES
         ('n-org-a', NULL, 'ORGANISER', 't', 'UTR123', 'BOOKING', 'org-a', FALSE),
         ('n-legacy', NULL, 'ORGANISER', 't', 'old', 'BOOKING', NULL, FALSE),
         ('n-guest', NULL, 'USER', 't', 'guest verified', 'BOOKING', NULL, FALSE),
         ('n-mine', 'u-1', 'USER', 't', 'mine', 'BOOKING', NULL, FALSE),
         ('n-bc-user', NULL, 'USER', 't', 'news', 'SYSTEM', NULL, TRUE),
         ('n-bc-org', NULL, 'ORGANISER', 't', 'payouts', 'SYSTEM', NULL, TRUE)`
      );
      const ra = (role: string, organizationId: string | null = null) =>
        ({ role, organizationId, venueSlug: null, eventId: null }) as never;
      const ids = async (u: string, a: never[]) => (await listNotifications(u, a)).map((n) => n.id).sort();
      assert.deepEqual(await ids("u-1", [ra("attendee")]), ["n-bc-user", "n-mine"]);
      assert.deepEqual(await ids("u-owner-a", [ra("organiser_owner", "org-a")]), ["n-bc-org", "n-bc-user", "n-org-a"]);
      assert.deepEqual(await ids("u-owner-b", [ra("organiser_owner", "org-b")]), ["n-bc-org", "n-bc-user"]);
      const ownerRows = await listNotifications("u-owner-a", [ra("organiser_owner", "org-a")]);
      const orgRow = ownerRows.find((n) => n.id === "n-org-a")!;
      assert.equal(orgRow.organizationId, "org-a", "API exposes the tenant tag it filtered on");
      assert.equal(orgRow.isBroadcast, false);
      assert.equal(ownerRows.find((n) => n.id === "n-bc-org")!.isBroadcast, true);
      assert.deepEqual(await listNotifications(null), []);
    } finally {
      await resetPoolForTests();
      for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
      Object.assign(process.env, saved);
    }
  }
);
