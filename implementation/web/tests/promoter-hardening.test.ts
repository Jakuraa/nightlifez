/**
 * Workstreams B (suspended influencer access), E (campaign date enforcement)
 * and F (promoter portal query scalability).
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";
import { hasPermission } from "../../shared/src/roles.ts";
import { hashSessionToken } from "../src/lib/auth.ts";
import { getSessionByToken } from "../src/lib/authStore.ts";
import { assignPromoterToEvent, derivePromoterPortalAccess, reviewCreatorApplication, submitCreatorApplication } from "../src/lib/creatorService.ts";
import {
  PROMOTER_INACTIVE_ERROR,
  createReferralLink,
  getPromoterPortalData,
  isCampaignLiveAt,
  listOrganiserPromoters,
  listPromoterPortalCommissions,
  recordReferralTouchpoint,
  upsertCampaign,
  upsertPromoter
} from "../src/lib/growthEngineService.ts";
import { getMemoryStore } from "../src/lib/memoryStore.ts";
import {
  createUpiClaimToken,
  submitAttendeeUpiClaim,
  upsertOrganiserPaymentProfile,
  verifyOrganiserUpiPayment
} from "../src/lib/organiserPaymentService.ts";
import { createDemoBooking, listCitiesAndEvents } from "../src/lib/repository.ts";

const ORG_ID = "org-nightlifez-originals";
const OWNER = { id: "usr-organiser-owner", email: "organiser@nightlifez.test", role: "organiser_owner" };
const uniq = () => crypto.randomBytes(3).toString("hex");

async function orgEvents() {
  const { events } = await listCitiesAndEvents({}, { includeNonPublished: true });
  const mine = events.filter((e) => e.organizationId === ORG_ID && e.tiers.length > 0);
  assert.ok(mine.length >= 2);
  return { a: mine[0]!, b: mine[1]! };
}

function makeUser(phone: string) {
  const id = `usr-hard-${uniq()}`;
  const user = {
    id,
    email: `${id}@p.test`,
    fullName: "Hardening Promoter",
    phone,
    phoneVerifiedAt: new Date().toISOString(),
    preferredCitySlug: "bengaluru",
    favoriteCategories: [],
    status: "ACTIVE" as const,
    createdAt: new Date().toISOString(),
    passwordHash: null
  };
  getMemoryStore().users.push(user as never);
  return user;
}

function issueSession(userId: string): string {
  const token = crypto.randomBytes(24).toString("hex");
  getMemoryStore().sessions.push({
    id: `ses_h_${uniq()}`,
    userId,
    tokenHash: hashSessionToken(token),
    expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    createdAt: new Date().toISOString()
  });
  return token;
}

const promoterInput = (over: Record<string, unknown>) => ({
  organizationId: ORG_ID,
  promoterType: "INFLUENCER",
  name: "Hardening",
  email: `h_${uniq()}@p.test`,
  referralCode: `HRD${uniq().toUpperCase()}`,
  commissionMode: "FLAT",
  commissionPercent: 0,
  commissionFlatInr: 50,
  holdDays: 0,
  ...over
});

async function withUpi<T>(fn: () => Promise<T>): Promise<T> {
  await upsertOrganiserPaymentProfile(ORG_ID, { upiEnabled: true, upiId: "nightlifez@okaxis", payeeDisplayName: "NLZ", paymentInstructions: "Pay via UPI." }, OWNER);
  return fn();
}

// ---------------------------------------------------------------- B
test("B: suspension removes portal, links, assignment and attribution at once, including stale sessions; reactivation restores", async () => {
  const { a } = await orgEvents();
  const phone = `+9197${String(Date.now()).slice(-8)}`;
  const user = makeUser(phone);
  const promoter = await upsertPromoter(promoterInput({ phone, status: "ACTIVE" }), OWNER);
  assert.deepEqual(await derivePromoterPortalAccess(user), [ORG_ID]);
  const token = issueSession(user.id);
  let session = await getSessionByToken(token);
  assert.ok(hasPermission(session.assignments, "promoter:portal:read", { organizationId: ORG_ID }));
  assert.equal((await getPromoterPortalData(user as never)).promoters.length, 1);
  await createReferralLink({ organizationId: ORG_ID, promoterId: promoter.id, eventId: a.id, vanitySlug: `hard-${uniq()}`, placement: "ig" }, OWNER);

  // Suspend through the organiser promoter form.
  await upsertPromoter(promoterInput({ id: promoter.id, phone, referralCode: promoter.referralCode, status: "SUSPENDED" }), OWNER);

  session = await getSessionByToken(token); // the SAME, already-issued session
  assert.ok(!hasPermission(session.assignments, "promoter:portal:read", { organizationId: ORG_ID }), "stale session loses the portal immediately");
  assert.deepEqual(await derivePromoterPortalAccess(user), [], "a suspended record never re-derives the role");
  assert.equal((await getPromoterPortalData(user as never)).promoters.length, 0, "portal returns nothing (route answers 403)");
  assert.equal((await listPromoterPortalCommissions(user, {})).total, 0);
  await assert.rejects(
    () => createReferralLink({ organizationId: ORG_ID, promoterId: promoter.id, eventId: a.id, vanitySlug: `hard-${uniq()}`, placement: "ig" }, OWNER),
    new RegExp(PROMOTER_INACTIVE_ERROR.slice(0, 30))
  );
  await assert.rejects(() => assignPromoterToEvent({ promoterId: promoter.id, organizationId: ORG_ID, eventId: a.id }), /Forbidden/);
  assert.equal(await recordReferralTouchpoint({ code: promoter.referralCode, touchType: "CLICK" }, { visitorToken: `v_${uniq()}` }), null, "clicks no longer attribute");
  assert.ok(
    getMemoryStore().auditLogs.some((l) => l.action === "PROMOTER_PORTAL_ROLE_REVOKED" && l.targetId === user.id),
    "revocation is audited"
  );

  // Reactivation restores access through the normal derivation path.
  await upsertPromoter(promoterInput({ id: promoter.id, phone, referralCode: promoter.referralCode, status: "ACTIVE" }), OWNER);
  assert.deepEqual(await derivePromoterPortalAccess(user), [ORG_ID]);
  session = await getSessionByToken(token);
  assert.ok(hasPermission(session.assignments, "promoter:portal:read", { organizationId: ORG_ID }));
  assert.equal((await getPromoterPortalData(user as never)).promoters.length, 1);
});

test("B: creator-review suspension revokes the approval-granted role; other orgs' roles are untouched", async () => {
  const userId = `usr-creator-${uniq()}`;
  const app = await submitCreatorApplication(
    { displayName: "Suspend Me", primaryPlatform: "INSTAGRAM", instagramUrl: "https://instagram.com/suspendme", followerCount: 10000, avgViews: 900, termsAccepted: true },
    { userId, phone: `+9198${String(Date.now()).slice(-8)}`, email: `${userId}@c.test` }
  );
  await reviewCreatorApplication({ applicationId: app.id, organizationId: ORG_ID, decision: "APPROVED", commissionPercent: 10, eventIds: [] }, OWNER);
  getMemoryStore().roleAssignments.push({ id: `ra_${uniq()}`, userId, role: "promoter_partner", organizationId: "org-other", venueSlug: null, eventId: null, grantedBy: "x", createdAt: new Date().toISOString() } as never);
  await reviewCreatorApplication({ applicationId: app.id, organizationId: ORG_ID, decision: "SUSPENDED", eventIds: [] }, OWNER);
  const mine = getMemoryStore().roleAssignments.filter((r) => r.userId === userId && r.role === "promoter_partner");
  assert.ok(!mine.some((r) => r.organizationId === ORG_ID), "suspended org role removed");
  assert.ok(mine.some((r) => r.organizationId === "org-other"), "unrelated organisation untouched");
});

test("B: a promoter suspended between booking and organiser verification earns nothing automatically (HELD_REVIEW)", async () => {
  const { a } = await orgEvents();
  const promoter = await upsertPromoter(promoterInput({ status: "ACTIVE" }), OWNER);
  await withUpi(async () => {
    const booking = await createDemoBooking(
      { eventSlug: a.slug, attendeeName: "Held Buyer", attendeeEmail: `held_${uniq()}@b.test`, referralCode: promoter.referralCode, paymentChannel: "ORGANISER_UPI", items: [{ tierId: a.tiers[0]!.id, quantity: 1 }] } as never,
      { visitorToken: null, clientIp: "10.9.0.7", userId: null }
    );
    await upsertPromoter(promoterInput({ id: promoter.id, referralCode: promoter.referralCode, status: "SUSPENDED" }), OWNER);
    await submitAttendeeUpiClaim(booking.id, { claimedPaid: true, transactionRef: `UTR${uniq().toUpperCase()}A`, claimToken: createUpiClaimToken(booking.id, booking.referenceCode) }, null);
    await verifyOrganiserUpiPayment(booking.id, { decision: "APPROVE", expectedAmountInr: booking.totalInr }, OWNER);
    const comm = (await listOrganiserPromoters(ORG_ID)).commissions.find((c) => c.bookingId === booking.id);
    assert.ok(comm, "attribution made while active is preserved");
    assert.equal(comm!.status, "HELD_REVIEW");
  });
});

// ---------------------------------------------------------------- E
test("E: campaign liveness uses the server clock with exact [start, end) boundaries", () => {
  const c = { status: "ACTIVE", startsAt: "2026-12-08T00:00:00.000Z", endsAt: "2026-12-08T18:30:00.000Z" }; // ends midnight IST
  assert.equal(isCampaignLiveAt(c, "2026-12-07T23:59:59.999Z"), false, "before start");
  assert.equal(isCampaignLiveAt(c, "2026-12-08T00:00:00.000Z"), true, "start is inclusive");
  assert.equal(isCampaignLiveAt(c, "2026-12-08T18:29:59.999Z"), true, "23:59:59.999 IST");
  assert.equal(isCampaignLiveAt(c, "2026-12-08T18:30:00.000Z"), false, "end is exclusive (00:00 IST next day)");
  assert.equal(isCampaignLiveAt({ ...c, status: "PAUSED" }, "2026-12-08T10:00:00.000Z"), false);
});

test("E: links refuse ended / foreign-event campaigns; clicks only carry a live campaign; fallback only to the event's live campaign", async () => {
  const { a, b } = await orgEvents();
  const promoter = await upsertPromoter(promoterInput({ status: "ACTIVE" }), OWNER);
  const now = Date.now();
  const iso = (ms: number) => new Date(now + ms).toISOString();
  const mk = (name: string, startsAt: string, endsAt: string, eventIds: string[]) =>
    upsertCampaign({ organizationId: ORG_ID, name: `${name} ${uniq()}`, eventIds, attributionModel: "LAST_CLICK", attributionWindowDays: 14, status: "ACTIVE", startsAt, endsAt }, OWNER);
  const ended = await mk("Ended", iso(-10 * 86400e3), iso(-86400e3), [a.id]);
  const future = await mk("Future", iso(86400e3), iso(10 * 86400e3), [a.id]);
  const live = await mk("Live", iso(-86400e3), iso(10 * 86400e3), [a.id]);

  await assert.rejects(() => createReferralLink({ organizationId: ORG_ID, campaignId: ended.id, promoterId: promoter.id, eventId: a.id, placement: "ig" }, OWNER), /Campaign has ended/);
  await assert.rejects(() => createReferralLink({ organizationId: ORG_ID, campaignId: live.id, promoterId: promoter.id, eventId: b.id, placement: "ig" }, OWNER), /not part of this campaign/);
  const futureLink = await createReferralLink({ organizationId: ORG_ID, campaignId: future.id, promoterId: promoter.id, eventId: a.id, vanitySlug: `fut-${uniq()}`, placement: "ig" }, OWNER);
  const liveLink = await createReferralLink({ organizationId: ORG_ID, campaignId: live.id, promoterId: promoter.id, eventId: a.id, vanitySlug: `live-${uniq()}`, placement: "ig" }, OWNER);

  const t1 = await recordReferralTouchpoint({ code: futureLink.vanitySlug!, touchType: "CLICK" }, { visitorToken: `v_${uniq()}` });
  assert.equal(t1!.campaignId, null, "click before the campaign starts carries no campaign");
  assert.equal(t1!.promoterId, promoter.id, "the promoter click itself is still recorded");
  const visitor = `v_${uniq()}`;
  const t2 = await recordReferralTouchpoint({ code: liveLink.vanitySlug!, touchType: "CLICK" }, { visitorToken: visitor });
  assert.equal(t2!.campaignId, live.id);

  // The campaign ends right after the click; the in-window conversion keeps its legitimate campaign credit.
  const stored = getMemoryStore().campaigns.find((c) => c.id === live.id)!;
  stored.endsAt = new Date(Date.parse(t2!.createdAt) + 1).toISOString();
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(isCampaignLiveAt(stored, new Date().toISOString()), false, "campaign has ended by checkout time");
  const booking = await createDemoBooking(
    { eventSlug: a.slug, attendeeName: "E Buyer", attendeeEmail: `e_${uniq()}@b.test`, paymentChannel: "ORGANISER_UPI", items: [{ tierId: a.tiers[0]!.id, quantity: 1 }] } as never,
    { visitorToken: visitor, clientIp: "10.9.0.8", userId: null }
  );
  const attr = getMemoryStore().referralAttributions.find((x) => x.bookingId === booking.id)!;
  assert.equal(attr.promoterId, promoter.id);
  assert.equal(attr.campaignId, live.id, "touch made during the campaign keeps the campaign");

  // A buyer with no campaign touch gets the event's LIVE campaign (its attribution rules),
  // never the ended campaign a client names, nor an ended/future one.
  const other = await mk("Unrelated live", iso(-86400e3), iso(10 * 86400e3), [a.id]);
  const b2 = await createDemoBooking(
    { eventSlug: a.slug, attendeeName: "E Buyer 2", attendeeEmail: `e2_${uniq()}@b.test`, referralCode: promoter.referralCode, campaignId: ended.id, paymentChannel: "ORGANISER_UPI", items: [{ tierId: a.tiers[0]!.id, quantity: 1 }] } as never,
    { visitorToken: `v_${uniq()}`, clientIp: "10.9.0.9", userId: null }
  );
  const attr2 = getMemoryStore().referralAttributions.find((x) => x.bookingId === b2.id)!;
  assert.equal(attr2.promoterId, promoter.id, "promoter still credited via code");
  assert.equal(attr2.campaignId, other.id, "only the live campaign covering the event qualifies");
  assert.notEqual(attr2.campaignId, future.id, "a future campaign is never credited");
  assert.notEqual(attr2.campaignId, ended.id, "a client-supplied ended campaign is not trusted");
});

// ---------------------------------------------------------------- F
const TEST_DB_URL = process.env.TEST_DATABASE_URL?.trim();

test(
  "F+B (Postgres): portal reads only the caller's rows on a large organisation, uses indexes, is fast; suspension revokes",
  { skip: !TEST_DB_URL ? "Set TEST_DATABASE_URL to an isolated test Postgres DB to run" : false },
  async () => {
    const saved = { ...process.env };
    const { resetPoolForTests, getPool } = await import("../src/lib/db.ts");
    const { ensureSchemaBootstrapped } = await import("../src/lib/bootstrapDb.ts");
    const growth = await import("../src/lib/growthEngineService.ts");
    try {
      for (const k of ["VERCEL", "VERCEL_ENV", "NIGHTLIFEZ_DEMO_MODE"]) delete process.env[k];
      process.env.NIGHTLIFEZ_ENV = "test";
      process.env.DATABASE_URL = TEST_DB_URL;
      await resetPoolForTests();
      await getPool()!.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
      await resetPoolForTests();
      const pool = getPool()!;
      await ensureSchemaBootstrapped(pool);

      // Large organisation: 500 other promoters, 120k touchpoints, 3k links.
      await pool.query(`
        INSERT INTO promoters (id, organization_id, name, email, referral_code, is_active, status, notes)
        SELECT 'prm_bulk_' || g, '${ORG_ID}', 'Bulk ' || g, 'bulk' || g || '@p.test', 'BULK' || g, TRUE, 'ACTIVE', 'organiser-only note'
        FROM generate_series(1, 500) g`);
      await pool.query(`
        INSERT INTO referral_links (id, organization_id, promoter_id, code, destination_path)
        SELECT 'lnk_bulk_' || g, '${ORG_ID}', 'prm_bulk_' || (1 + g % 500), 'BULKL' || g, '/events/x'
        FROM generate_series(1, 3000) g`);
      await pool.query(`
        INSERT INTO referral_touchpoints (id, organization_id, promoter_id, visitor_token_hash, touch_type, created_at)
        SELECT 'tch_bulk_' || g, '${ORG_ID}', 'prm_bulk_' || (1 + g % 500), md5(g::text), 'CLICK', NOW() - (g || ' seconds')::interval
        FROM generate_series(1, 120000) g`);

      const phone = "+919700012345";
      await pool.query(
        `INSERT INTO users (id, email, full_name, phone, phone_verified_at, status) VALUES ('usr-portal-big', 'big@p.test', 'Big', $1, NOW(), 'ACTIVE')
         ON CONFLICT (id) DO NOTHING`,
        [phone]
      );
      const me = await growth.upsertPromoter(promoterInput({ phone, notes: "do not show the promoter", status: "ACTIVE" }), OWNER);
      await pool.query(`
        INSERT INTO referral_touchpoints (id, organization_id, promoter_id, visitor_token_hash, touch_type)
        SELECT 'tch_me_' || g, '${ORG_ID}', $1, md5('me' || g), 'CLICK' FROM generate_series(1, 40) g`, [me.id]);
      await pool.query("ANALYZE");

      const user = { id: "usr-portal-big", email: "big@p.test", fullName: "Big", phone, phoneVerifiedAt: new Date().toISOString(), status: "ACTIVE" } as never;
      // Warm caches, then measure.
      await growth.getPromoterPortalData(user);
      const t0 = performance.now();
      const portal = await growth.getPromoterPortalData(user);
      const portalMs = performance.now() - t0;
      const t1 = performance.now();
      const orgWide = await growth.listOrganiserPromoters(ORG_ID);
      const orgWideMs = performance.now() - t1;

      assert.equal(portal.promoters.length, 1);
      assert.equal(portal.promoters[0]!.id, me.id);
      assert.equal(portal.promoters[0]!.notes, null, "organiser-only notes are stripped");
      assert.equal((portal.promoters[0] as { clicks?: number }).clicks, 40, "stats computed from the caller's own touches");
      assert.ok(portal.links.every((l) => l.promoterId === me.id));
      assert.equal(orgWide.promoters.length, 501);

      const plan = await pool.query(
        `EXPLAIN SELECT promoter_id, event_id, visitor_token_hash, touch_type FROM referral_touchpoints
         WHERE organization_id = $1 AND ($2::text[] IS NULL OR promoter_id = ANY($2))`,
        [ORG_ID, [me.id]]
      );
      const planText = plan.rows.map((r) => String(r["QUERY PLAN"])).join("\n");
      console.log(`[F] portal ${portalMs.toFixed(1)}ms vs organisation-wide ${orgWideMs.toFixed(1)}ms on 120k touchpoints / 501 promoters\n${planText}`);
      assert.match(planText, /idx_referral_touchpoints_org_promoter/, "scoped touchpoint read uses the (org, promoter) index");
      assert.ok(portalMs < 500, `portal ${portalMs.toFixed(1)}ms`);
      assert.ok(portalMs * 3 < orgWideMs, "portal does not pay for the whole organisation");

      // B on Postgres: derive grants the role; suspension revokes it in the DB (stale sessions reload
      // assignments per request), the portal and paginated history go empty, links are refused.
      const creator = await import("../src/lib/creatorService.ts");
      assert.deepEqual(await creator.derivePromoterPortalAccess(user), [ORG_ID]);
      const roleCount = async () =>
        Number((await pool.query("SELECT COUNT(*)::int AS n FROM role_assignments WHERE user_id = 'usr-portal-big' AND role = 'promoter_partner'")).rows[0].n);
      assert.equal(await roleCount(), 1);
      await growth.upsertPromoter(promoterInput({ id: me.id, phone, referralCode: me.referralCode, status: "SUSPENDED" }), OWNER);
      assert.equal(await roleCount(), 0, "portal role revoked in Postgres");
      assert.deepEqual(await creator.derivePromoterPortalAccess(user), [], "not re-derived while suspended");
      assert.equal((await growth.getPromoterPortalData(user)).promoters.length, 0);
      assert.equal((await growth.listPromoterPortalCommissions(user, {})).total, 0);
      const evt = (await pool.query("SELECT id FROM events WHERE organization_id = $1 LIMIT 1", [ORG_ID])).rows[0];
      if (evt) {
        await assert.rejects(
          () => growth.createReferralLink({ organizationId: ORG_ID, promoterId: me.id, eventId: String(evt.id), placement: "ig" }, OWNER),
          /suspended or inactive/
        );
      }
      const audited = await pool.query("SELECT 1 FROM audit_logs WHERE action = 'PROMOTER_PORTAL_ROLE_REVOKED' AND target_id = 'usr-portal-big'");
      assert.equal(audited.rowCount, 1, "revocation audited");
      await growth.upsertPromoter(promoterInput({ id: me.id, phone, referralCode: me.referralCode, status: "ACTIVE" }), OWNER);
      assert.deepEqual(await creator.derivePromoterPortalAccess(user), [ORG_ID], "reactivation restores");
      assert.equal(await roleCount(), 1);
    } finally {
      await resetPoolForTests();
      for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
      Object.assign(process.env, saved);
    }
  }
);
