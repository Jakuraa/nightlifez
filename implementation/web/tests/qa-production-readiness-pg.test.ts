import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";
import { hashSessionToken } from "../src/lib/auth.ts";
import { assignRoleToUser, getSessionByToken, revokeRoleFromUser } from "../src/lib/authStore.ts";
import { ensureSchemaBootstrapped } from "../src/lib/bootstrapDb.ts";
import { getPool, resetPoolForTests } from "../src/lib/db.ts";
import { moderateTarget, verifyAndCheckInTicket } from "../src/lib/operationsStore.ts";
import {
  createSettlementBatch,
  getOrganizationFinanceSummary
} from "../src/lib/operationsStore.ts";
import {
  submitAttendeeUpiClaim,
  upsertOrganiserPaymentProfile,
  verifyOrganiserUpiPayment
} from "../src/lib/organiserPaymentService.ts";
import { reconcileInitialPlatformAdmin } from "../src/lib/otpService.ts";
import { createDemoBooking } from "../src/lib/repository.ts";

const TEST_DB_URL = process.env.TEST_DATABASE_URL?.trim();
if (TEST_DB_URL) {
  const host = new URL(TEST_DB_URL).hostname;
  if (!["127.0.0.1", "localhost"].includes(host)) {
    throw new Error(`Refusing to run PG integration test against non-local host: ${host}`);
  }
}

test(
  "PostgreSQL Super Admin bootstrap reconciliation, concurrency, and fail-closed isolation",
  { skip: !TEST_DB_URL ? "Set TEST_DATABASE_URL to an isolated test Postgres DB to run" : false },
  async () => {
    const prevDb = process.env.DATABASE_URL;
    const prevEnv = process.env.VERCEL_ENV;
    const prevSecret = process.env.NIGHTLIFEZ_SESSION_SECRET;
    const prevAuthSecret = process.env.NIGHTLIFEZ_AUTH_SECRET;
    const prevAdminPhone = process.env.NIGHTLIFEZ_INITIAL_ADMIN_PHONE;

    process.env.DATABASE_URL = TEST_DB_URL;
    process.env.NIGHTLIFEZ_SESSION_SECRET = "pg-test-session-secret-32-bytes-min";
    process.env.NIGHTLIFEZ_AUTH_SECRET = "pg-test-auth-secret-32-bytes-minimum";

    await resetPoolForTests();
    const pool = getPool();
    assert.ok(pool);

    try {
      // 1. Seed non-production schema & data first so events/orgs exist, then simulate Production state
      delete process.env.VERCEL_ENV;
      await ensureSchemaBootstrapped(pool);

      // Clean up any leftover bootstrap test users/claims from earlier runs
      await pool.query("DELETE FROM platform_bootstrap_claims WHERE bootstrap_key = 'initial_platform_admin'");
      await pool.query("DELETE FROM users WHERE phone IN ('+917667602907', '+919999911111')");

      // Suspend synthetic QA users just like Production bootstrap does
      await pool.query("DELETE FROM role_assignments WHERE user_id LIKE 'usr-%'");
      await pool.query("UPDATE users SET status = 'SUSPENDED' WHERE id LIKE 'usr-%'");

      // 2. Reproduce exact production defect:
      // Owner signed in BEFORE NIGHTLIFEZ_INITIAL_ADMIN_PHONE was set, holding an active attendee session.
      const ownerId = `usr_owner_${crypto.randomUUID().slice(0, 8)}`;
      const unrelatedId = `usr_other_${crypto.randomUUID().slice(0, 8)}`;
      const ownerToken = crypto.randomBytes(32).toString("hex");
      const otherToken = crypto.randomBytes(32).toString("hex");

      await pool.query(
        `INSERT INTO users (id, email, full_name, phone, phone_verified_at, preferred_city_slug, status)
         VALUES ($1, NULL, 'Pradeep Jakuraa', '+917667602907', NOW(), 'bengaluru', 'ACTIVE'),
                ($2, NULL, 'Other Verified User', '+919999911111', NOW(), 'bengaluru', 'ACTIVE')`,
        [ownerId, unrelatedId]
      );
      await pool.query(
        `INSERT INTO role_assignments (id, user_id, role) VALUES ($1, $2, 'attendee'), ($3, $4, 'attendee')`,
        [`ra_${crypto.randomUUID().slice(0, 8)}`, ownerId, `ra_${crypto.randomUUID().slice(0, 8)}`, unrelatedId]
      );
      await pool.query(
        `INSERT INTO sessions (id, user_id, token_hash, expires_at)
         VALUES ($1, $2, $3, NOW() + INTERVAL '7 days'),
                ($4, $5, $6, NOW() + INTERVAL '7 days')`,
        [
          `ses_${crypto.randomUUID().slice(0, 8)}`,
          ownerId,
          hashSessionToken(ownerToken),
          `ses_${crypto.randomUUID().slice(0, 8)}`,
          unrelatedId,
          hashSessionToken(otherToken)
        ]
      );

      // Simulate stale claim pointing to a suspended QA admin with zero active super admins
      await pool.query(
        `INSERT INTO platform_bootstrap_claims (bootstrap_key, user_id) VALUES ('initial_platform_admin', 'usr-super-admin')`
      );

      // 3. Activate Production env with quotes/escaped newline around NIGHTLIFEZ_INITIAL_ADMIN_PHONE
      process.env.VERCEL_ENV = "production";
      process.env.NIGHTLIFEZ_INITIAL_ADMIN_PHONE = '"+917667602907\\n"';

      // Unrelated user session must remain attendee ONLY
      const otherSession = await getSessionByToken(otherToken);
      assert.deepEqual(otherSession.roles, ["attendee"]);
      assert.equal(otherSession.workspaces?.length, 1);

      // Concurrent reconciliation / session refresh on owner's verified session
      const [sA, sB] = await Promise.all([
        getSessionByToken(ownerToken),
        getSessionByToken(ownerToken)
      ]);
      assert.ok(sA.roles.includes("platform_super_admin"), "Owner session must receive platform_super_admin");
      assert.ok(sB.roles.includes("platform_super_admin"));
      assert.ok((sA.workspaces?.length ?? 0) >= 2);
      assert.ok(sA.workspaces?.some((w) => w.path === "/admin"));

      // Verify exactly ONE platform_super_admin row and ONE claim row and audit log
      const raCount = await pool.query(
        "SELECT count(*)::int AS cnt FROM role_assignments WHERE user_id = $1 AND role = 'platform_super_admin'",
        [ownerId]
      );
      assert.equal(raCount.rows[0].cnt, 1);

      const claimRow = await pool.query(
        "SELECT user_id FROM platform_bootstrap_claims WHERE bootstrap_key = 'initial_platform_admin'"
      );
      assert.equal(claimRow.rows[0].user_id, ownerId);

      const auditRow = await pool.query(
        "SELECT action, target_id FROM audit_logs WHERE action = 'BOOTSTRAP_INITIAL_ADMIN' AND target_id = $1",
        [ownerId]
      );
      assert.ok((auditRow.rowCount ?? 0) >= 1);

      // 4. Even if NIGHTLIFEZ_INITIAL_ADMIN_PHONE were changed later while an active admin exists,
      // another user must NOT be promoted!
      process.env.NIGHTLIFEZ_INITIAL_ADMIN_PHONE = "+919999911111";
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const promoted = await reconcileInitialPlatformAdmin(client, otherSession.user!);
        await client.query("COMMIT");
        assert.equal(promoted, false, "Must not overwrite or promote a second user when an active super admin exists");
      } finally {
        client.release();
      }

      // 4b. Concurrent Super Admin revocation & suspension hardening
      const ownerSession = sA.user!;
      const secondAdmin = otherSession.user!;
      const ownerSuperRow = await pool.query(
        "SELECT id FROM role_assignments WHERE user_id = $1 AND role = 'platform_super_admin' LIMIT 1",
        [ownerId]
      );
      const ownerSuperAssignmentId = String(ownerSuperRow.rows[0].id);

      // Grant secondAdmin platform_super_admin so 2 active super admins exist
      const secondAssignment = await assignRoleToUser(
        { userId: secondAdmin.id, role: "platform_super_admin" },
        ownerSession
      );

      // Concurrent revocation race: both try to revoke each other's super admin role simultaneously
      await pool.query("DELETE FROM audit_logs WHERE action IN ('REVOKE_ROLE', 'MOD_USER_SUSPEND')");
      const revokeRace = await Promise.allSettled([
        revokeRoleFromUser(ownerSuperAssignmentId, secondAdmin),
        revokeRoleFromUser(secondAssignment.id, ownerSession)
      ]);
      assert.equal(revokeRace.filter((r) => r.status === "fulfilled").length, 1, "Exactly 1 concurrent revocation may succeed");
      assert.equal(revokeRace.filter((r) => r.status === "rejected").length, 1, "Second concurrent revocation must fail");

      const revokeAudits = await pool.query("SELECT id FROM audit_logs WHERE action = 'REVOKE_ROLE'");
      assert.equal(revokeAudits.rowCount, 1, "Exactly 1 REVOKE_ROLE audit log must be written");

      const activeAfterRevoke = await pool.query(
        `SELECT COUNT(DISTINCT ra.user_id)::int AS cnt
         FROM role_assignments ra
         JOIN users u ON u.id = ra.user_id
         WHERE ra.role = 'platform_super_admin' AND u.status <> 'SUSPENDED'`
      );
      assert.equal(Number(activeAfterRevoke.rows[0].cnt), 1, "At least 1 active Super Admin must remain after concurrent revocation");

      // Ensure both ownerId and secondAdmin hold platform_super_admin for suspension race
      const ownerHasSuper = await pool.query(
        "SELECT id FROM role_assignments WHERE user_id = $1 AND role = 'platform_super_admin' LIMIT 1",
        [ownerId]
      );
      let currentOwnerRaId = ownerHasSuper.rows[0]?.id as string | undefined;
      if (!currentOwnerRaId) {
        currentOwnerRaId = (await assignRoleToUser({ userId: ownerId, role: "platform_super_admin" }, secondAdmin)).id;
      }
      const secondHasSuper = await pool.query(
        "SELECT id FROM role_assignments WHERE user_id = $1 AND role = 'platform_super_admin' LIMIT 1",
        [secondAdmin.id]
      );
      let currentSecondRaId = secondHasSuper.rows[0]?.id as string | undefined;
      if (!currentSecondRaId) {
        currentSecondRaId = (await assignRoleToUser({ userId: secondAdmin.id, role: "platform_super_admin" }, ownerSession)).id;
      }

      // Self-suspension must be rejected
      await assert.rejects(
        () =>
          moderateTarget(
            { targetType: "user", targetId: ownerId, decision: "SUSPEND", note: "Self test" },
            { id: ownerId, email: ownerSession.email, role: "platform_super_admin" }
          ),
        /own account/i
      );

      // Concurrent suspension race: both try to suspend each other simultaneously
      const suspendRace = await Promise.allSettled([
        moderateTarget(
          { targetType: "user", targetId: ownerId, decision: "SUSPEND", note: "Race A" },
          { id: secondAdmin.id, email: secondAdmin.email, role: "platform_super_admin" }
        ),
        moderateTarget(
          { targetType: "user", targetId: secondAdmin.id, decision: "SUSPEND", note: "Race B" },
          { id: ownerId, email: ownerSession.email, role: "platform_super_admin" }
        )
      ]);
      assert.equal(suspendRace.filter((r) => r.status === "fulfilled").length, 1, "Exactly 1 concurrent suspension may succeed");
      assert.equal(suspendRace.filter((r) => r.status === "rejected").length, 1, "Second concurrent suspension must fail");

      const suspendAudits = await pool.query("SELECT id FROM audit_logs WHERE action = 'MOD_USER_SUSPEND'");
      assert.equal(suspendAudits.rowCount, 1, "Exactly 1 MOD_USER_SUSPEND audit log must be written");

      const activeAfterSuspend = await pool.query(
        `SELECT COUNT(DISTINCT ra.user_id)::int AS cnt
         FROM role_assignments ra
         JOIN users u ON u.id = ra.user_id
         WHERE ra.role = 'platform_super_admin' AND u.status <> 'SUSPENDED'`
      );
      assert.equal(Number(activeAfterSuspend.rows[0].cnt), 1, "At least 1 active Super Admin must remain after concurrent suspension");

      // Re-activate both users and ensure cross-operation race (revocation vs suspension) also leaves 1 active Super Admin
      await pool.query("UPDATE users SET status = 'ACTIVE' WHERE id = ANY($1::text[])", [[ownerId, secondAdmin.id]]);
      await pool.query("DELETE FROM audit_logs WHERE action IN ('REVOKE_ROLE', 'MOD_USER_SUSPEND')");

      const crossRace = await Promise.allSettled([
        revokeRoleFromUser(currentSecondRaId!, ownerSession),
        moderateTarget(
          { targetType: "user", targetId: ownerId, decision: "SUSPEND", note: "Cross race" },
          { id: secondAdmin.id, email: secondAdmin.email, role: "platform_super_admin" }
        )
      ]);
      assert.equal(crossRace.filter((r) => r.status === "fulfilled").length, 1, "Exactly 1 cross-operation (revoke vs suspend) may succeed");
      assert.equal(crossRace.filter((r) => r.status === "rejected").length, 1, "Second cross-operation must fail");

      const activeAfterCross = await pool.query(
        `SELECT COUNT(DISTINCT ra.user_id)::int AS cnt
         FROM role_assignments ra
         JOIN users u ON u.id = ra.user_id
         WHERE ra.role = 'platform_super_admin' AND u.status <> 'SUSPENDED'`
      );
      assert.equal(Number(activeAfterCross.rows[0].cnt), 1, "At least 1 active Super Admin must remain after revoke-vs-suspend race");

      // Restore ownerId ACTIVE & holding platform_super_admin for downstream steps
      await pool.query("UPDATE users SET status = 'ACTIVE' WHERE id = $1", [ownerId]);
      const ownerRestore = await pool.query(
        "SELECT 1 FROM role_assignments WHERE user_id = $1 AND role = 'platform_super_admin'",
        [ownerId]
      );
      if ((ownerRestore.rowCount ?? 0) === 0) {
        await pool.query(
          "INSERT INTO role_assignments (id, user_id, role, granted_by) VALUES ($1, $2, 'platform_super_admin', $2)",
          [`ra_${crypto.randomUUID().slice(0, 12)}`, ownerId]
        );
      }

      // 5. PostgreSQL concurrency tests: booking quota exhaustion, concurrent UPI approval, concurrent QR scan
      delete process.env.VERCEL_ENV;
      await upsertOrganiserPaymentProfile(
        "org-nightlifez-originals",
        { upiEnabled: true, upiId: "pg.race@okicici", payeeDisplayName: "PG Race Test" },
        { id: ownerId, email: "owner@nightlifez.test", role: "platform_super_admin" }
      );

      // Set a test tier quota to exactly 2
      const testTierId = "tier-solstice-ga";
      const origQuotaRes = await pool.query("SELECT remaining_quota FROM ticket_tiers WHERE id = $1", [testTierId]);
      const origQuota = Number(origQuotaRes.rows[0].remaining_quota);
      await pool.query("UPDATE ticket_tiers SET remaining_quota = 2 WHERE id = $1", [testTierId]);

      try {
        const raceResults = await Promise.allSettled(
          Array.from({ length: 5 }, (_, idx) =>
            createDemoBooking({
              eventSlug: "solstice-soundwave-bengaluru-2026",
              attendeeName: `Race Buyer ${idx}`,
              attendeeEmail: `race${idx}@nightlifez.test`,
              paymentChannel: "ORGANISER_UPI",
              items: [{ tierId: testTierId, quantity: 1 }]
            })
          )
        );
        const fulfilled = raceResults.filter((r) => r.status === "fulfilled");
        const rejected = raceResults.filter((r) => r.status === "rejected");
        assert.equal(fulfilled.length, 2, "Exactly 2 concurrent bookings should succeed when quota = 2");
        assert.equal(rejected.length, 3, "Remaining 3 concurrent bookings must fail on quota exhaustion");

        const quotaAfterRace = await pool.query("SELECT remaining_quota FROM ticket_tiers WHERE id = $1", [testTierId]);
        assert.equal(Number(quotaAfterRace.rows[0].remaining_quota), 0, "Remaining quota must never go negative");

        // Concurrent UPI verification on the first fulfilled booking
        const bFirst = (fulfilled[0] as PromiseFulfilledResult<Awaited<ReturnType<typeof createDemoBooking>>>).value;
        const { createUpiClaimToken } = await import("../src/lib/organiserPaymentService.ts");
        const claimTok = createUpiClaimToken(bFirst.id, bFirst.referenceCode);
        await submitAttendeeUpiClaim(
          bFirst.id,
          { claimedPaid: true, transactionRef: `UTRPG${Date.now()}`, claimToken: claimTok },
          null
        );

        const verifyRace = await Promise.allSettled([
          verifyOrganiserUpiPayment(
            bFirst.id,
            { decision: "APPROVE", expectedAmountInr: bFirst.totalInr },
            { id: ownerId, email: "owner@nightlifez.test", role: "platform_super_admin" }
          ),
          verifyOrganiserUpiPayment(
            bFirst.id,
            { decision: "APPROVE", expectedAmountInr: bFirst.totalInr },
            { id: ownerId, email: "owner@nightlifez.test", role: "platform_super_admin" }
          )
        ]);
        assert.equal(verifyRace.filter((r) => r.status === "fulfilled").length, 1);
        assert.equal(verifyRace.filter((r) => r.status === "rejected").length, 1);

        const ticketRows = await pool.query("SELECT * FROM tickets WHERE booking_id = $1", [bFirst.id]);
        assert.equal(ticketRows.rowCount, 1, "Concurrent approval must issue exactly 1 ticket");

        // Concurrent QR check-in race
        const qrToken = String(ticketRows.rows[0].qr_token);
        const scanRace = await Promise.all([
          verifyAndCheckInTicket(
            { eventId: bFirst.eventId, ticketCodeOrToken: qrToken, deviceId: "gate-a" },
            { id: ownerId, email: "gate@nightlifez.test" }
          ),
          verifyAndCheckInTicket(
            { eventId: bFirst.eventId, ticketCodeOrToken: qrToken, deviceId: "gate-b" },
            { id: ownerId, email: "gate@nightlifez.test" }
          )
        ]);
        assert.equal(scanRace.filter((s) => s.valid && s.result === "VALID").length, 1);
        assert.equal(scanRace.filter((s) => !s.valid && s.result === "ALREADY_USED").length, 1);

        // 6. CR-08 & CR-11 PostgreSQL settlement concurrency & reconciliation test
        const settlePeriod = `PG Settlement Race ${Date.now()}`;
        const summaryBeforeSettle = await getOrganizationFinanceSummary("org-nightlifez-originals");
        assert.ok(summaryBeforeSettle.currentAvailableBalanceInr > 0, "Expected positive unsettled balance before settlement");

        const settleRace = await Promise.allSettled(
          Array.from({ length: 5 }, (_, idx) =>
            createSettlementBatch(
              {
                organizationId: "org-nightlifez-originals",
                periodLabel: idx === 0 ? settlePeriod : `${settlePeriod} ${idx}`
              },
              { id: ownerId, email: "owner@nightlifez.test", role: "platform_super_admin" }
            )
          )
        );
        const settledOk = settleRace.filter((r) => r.status === "fulfilled");
        const settledErr = settleRace.filter((r) => r.status === "rejected");
        assert.equal(settledOk.length, 1, "Exactly 1 concurrent settlement batch may succeed for an organization");
        assert.equal(settledErr.length, 4, "Remaining concurrent settlement attempts must fail safely");

        const summaryAfterSettle = await getOrganizationFinanceSummary("org-nightlifez-originals");
        assert.equal(summaryAfterSettle.currentAvailableBalanceInr, 0, "Available balance must drop to 0 after settlement");
        assert.equal(
          summaryAfterSettle.previousPayoutsInr,
          summaryBeforeSettle.previousPayoutsInr + (settledOk[0] as PromiseFulfilledResult<Awaited<ReturnType<typeof createSettlementBatch>>>).value.netPayoutInr
        );

        // 7. Verify India LGD locations catalog is bootstrapped into PostgreSQL
        const lgdCountRes = await pool.query(
          "SELECT COUNT(*)::int AS cnt FROM cities WHERE is_active = TRUE"
        );
        assert.ok(Number(lgdCountRes.rows[0].cnt) >= 5073, "PostgreSQL cities table must contain all 5,073+ India LGD locations");

        // 8. CR-07 PostgreSQL check: NIGHTLIFEZ_ENV=production never leaks previewSyntheticOtp and uses WhatsApp Cloud API only
        const prevNlzEnv = process.env.NIGHTLIFEZ_ENV;
        const prevSmsProv = process.env.NIGHTLIFEZ_SMS_PROVIDER;
        const prevWaEnabled = process.env.WHATSAPP_ENABLED;
        const prevWaPhoneId = process.env.WHATSAPP_PHONE_NUMBER_ID;
        const prevWaToken = process.env.WHATSAPP_ACCESS_TOKEN;
        const origFetch = globalThis.fetch;
        process.env.NIGHTLIFEZ_ENV = "production";
        process.env.NIGHTLIFEZ_SMS_PROVIDER = "whatsapp";
        process.env.WHATSAPP_ENABLED = "true";
        process.env.WHATSAPP_PHONE_NUMBER_ID = "1234567890";
        process.env.WHATSAPP_ACCESS_TOKEN = "wa-test-token-for-pg";
        globalThis.fetch = (async () =>
          new Response(JSON.stringify({ messages: [{ id: "wamid.pg.test.1" }] }), { status: 200 })) as typeof fetch;
        try {
          const { requestOtpChallenge } = await import("../src/lib/otpService.ts");
          const prodOtp = await requestOtpChallenge(
            { phone: "+919876500001", countryCode: "+91" },
            `pg-prod-${Date.now()}`
          );
          assert.equal(prodOtp.previewSyntheticOtp, undefined, "Production PG OTP must NEVER expose previewSyntheticOtp");
        } finally {
          globalThis.fetch = origFetch;
          if (prevNlzEnv === undefined) delete process.env.NIGHTLIFEZ_ENV;
          else process.env.NIGHTLIFEZ_ENV = prevNlzEnv;
          if (prevSmsProv === undefined) delete process.env.NIGHTLIFEZ_SMS_PROVIDER;
          else process.env.NIGHTLIFEZ_SMS_PROVIDER = prevSmsProv;
          if (prevWaEnabled === undefined) delete process.env.WHATSAPP_ENABLED;
          else process.env.WHATSAPP_ENABLED = prevWaEnabled;
          if (prevWaPhoneId === undefined) delete process.env.WHATSAPP_PHONE_NUMBER_ID;
          else process.env.WHATSAPP_PHONE_NUMBER_ID = prevWaPhoneId;
          if (prevWaToken === undefined) delete process.env.WHATSAPP_ACCESS_TOKEN;
          else process.env.WHATSAPP_ACCESS_TOKEN = prevWaToken;
        }
      } finally {
        await pool.query("UPDATE ticket_tiers SET remaining_quota = $1 WHERE id = $2", [origQuota, testTierId]);
        await upsertOrganiserPaymentProfile(
          "org-nightlifez-originals",
          { upiEnabled: false, upiId: null, payeeDisplayName: null, paymentInstructions: null },
          { id: ownerId, email: "owner@nightlifez.test", role: "platform_super_admin" }
        );
      }
    } finally {
      // Restore synthetic QA accounts & clean up test-created bootstrap/settlement rows so shared local/CI DB remains usable for E2E
      try {
        delete process.env.VERCEL_ENV;
        delete process.env.NIGHTLIFEZ_ENV;
        delete process.env.NIGHTLIFEZ_INITIAL_ADMIN_PHONE;
        await pool.query("DELETE FROM platform_bootstrap_claims WHERE bootstrap_key = 'initial_platform_admin'");
        await pool.query("DELETE FROM ledger_entries WHERE entry_type = 'SETTLEMENT_PAYOUT' AND settlement_id IN (SELECT id FROM settlements WHERE period_label LIKE 'PG Settlement Race %')");
        await pool.query("UPDATE ledger_entries SET settlement_id = NULL WHERE settlement_id IN (SELECT id FROM settlements WHERE period_label LIKE 'PG Settlement Race %')");
        await pool.query("DELETE FROM settlements WHERE period_label LIKE 'PG Settlement Race %'");
        await pool.query("DELETE FROM users WHERE phone IN ('+917667602907', '+919999911111')");
        await pool.query("UPDATE users SET status = 'ACTIVE' WHERE id LIKE 'usr-%'");
        await resetPoolForTests();
        const restorePool = getPool();
        if (restorePool) {
          await ensureSchemaBootstrapped(restorePool);
        }
      } finally {
        await resetPoolForTests();
      }
      if (prevDb === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = prevDb;
      if (prevEnv === undefined) delete process.env.VERCEL_ENV;
      else process.env.VERCEL_ENV = prevEnv;
      if (prevSecret === undefined) delete process.env.NIGHTLIFEZ_SESSION_SECRET;
      else process.env.NIGHTLIFEZ_SESSION_SECRET = prevSecret;
      if (prevAuthSecret === undefined) delete process.env.NIGHTLIFEZ_AUTH_SECRET;
      else process.env.NIGHTLIFEZ_AUTH_SECRET = prevAuthSecret;
      if (prevAdminPhone === undefined) delete process.env.NIGHTLIFEZ_INITIAL_ADMIN_PHONE;
      else process.env.NIGHTLIFEZ_INITIAL_ADMIN_PHONE = prevAdminPhone;
    }
  }
);
