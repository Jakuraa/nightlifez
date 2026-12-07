/**
 * R2 organiser customer workspace on real PostgreSQL (spec docs/PHASE2_MASTER_SPEC.md §15,
 * tests T1–T19). The HTTP handlers are called directly with bearer sessions, so authorization,
 * tenant scoping, masking, audit and CSV output are exercised end to end below the router.
 *
 * Dataset (org A, hand-computed; "Nd" = created N days ago):
 *   C1 Asha (account; also buys from org B): T1 ev-past CONFIRMED ₹1000 61d (2 tickets, 1 checked in),
 *      T2 ev-future CONFIRMED ₹1500 5d (promoter), P1 pass ACTIVE ₹500 3d
 *   C2 Bilal (guest): T3 ev-future AWAITING_PAYMENT_VERIFICATION + UTR ₹800 2d  -> not paid
 *   C3 Chitra (guest, two phone spellings): T5 ev-past REFUNDED ₹700 10d (+refund row),
 *      TR1 trip ADVANCE_PAID paid ₹2000 8d, boarded
 *   C4 Dev (formula-injection name): T6 ev-past CONFIRMED ₹1200 40d (1 ticket, not checked in)
 *   C5 Esha: P2 pass EXPIRED after running (starts_at set) amount NULL 100d -> value unavailable
 *   C6 Farid: T7 CONFIRMED_DEMO ₹900 1d -> DEMO, never revenue
 *   C7 Gita: T8 CONFIRMED ₹0 1d -> FREE
 *
 * Runs only with TEST_DATABASE_URL pointing at an isolated local database.
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";
import { hashSessionToken } from "../src/lib/auth.ts";
import { ensureSchemaBootstrapped } from "../src/lib/bootstrapDb.ts";
import { getOrganizerCrmProfiles } from "../src/lib/crmCommsService.ts";
import {
  handleCustomerDetail,
  handleCustomerMetrics,
  handleCustomersExport,
  handleCustomersList
} from "../src/lib/crmWorkspaceHttp.ts";
import { getPool, resetPoolForTests } from "../src/lib/db.ts";
import { upsertOrganiserEvent } from "../src/lib/operationsStore.ts";

const TEST_DB_URL = process.env.TEST_DATABASE_URL?.trim();
if (TEST_DB_URL) {
  const host = new URL(TEST_DB_URL).hostname;
  if (!["127.0.0.1", "localhost", ""].includes(host)) {
    throw new Error(`Refusing to run PG integration test against non-local host: ${host}`);
  }
}

const RUN = `${Date.now().toString(36)}${crypto.randomBytes(3).toString("hex")}`;
const ORG_A = `org-r2a-${RUN}`;
const ORG_B = `org-r2b-${RUN}`;
const ORG_L = `org-r2l-${RUN}`;
const OWNER = { id: "usr-r2-owner-seed", email: "owner@r2.test", role: "organiser_owner" };
// Unique 10-digit Indian mobiles for this run: 9 + 6 random digits + 3-digit suffix.
const BASE = String(crypto.randomInt(100000, 999999));
const mob = (i: number) => `9${BASE}${String(i).padStart(3, "0")}`;

type Json = Record<string, any>;

test(
  "R2 organiser CRM on PostgreSQL: tenancy, roles, search, metrics, export, scale",
  { skip: !TEST_DB_URL ? "Set TEST_DATABASE_URL to an isolated test Postgres DB to run" : false },
  async (t) => {
    const prevDb = process.env.DATABASE_URL;
    const prevAuthSecret = process.env.NIGHTLIFEZ_AUTH_SECRET;
    process.env.DATABASE_URL = TEST_DB_URL;
    process.env.NIGHTLIFEZ_AUTH_SECRET = "pg-test-auth-secret-32-bytes-minimum";
    await resetPoolForTests();
    const pool = getPool();
    assert.ok(pool);
    let seq = 0;
    const id = (p: string) => `${p}-${RUN}-${++seq}`;

    try {
      await ensureSchemaBootstrapped(pool);
      for (const [org, name] of [
        [ORG_A, "R2 Org A"],
        [ORG_B, "R2 Org B"],
        [ORG_L, "R2 Org Large"]
      ]) {
        await pool.query(
          `INSERT INTO organizations (id, slug, name, legal_name, contact_email, city_slug, approval_status)
           VALUES ($1, $1, $2, $2, 'r2@nightlifez.test', 'bengaluru', 'APPROVED')`,
          [org, name]
        );
      }
      const mkEvent = async (org: string, title: string, past: boolean) => {
        const evt = await upsertOrganiserEvent(
          {
            organizationId: org,
            venueSlug: "skyline-amphitheatre-bengaluru",
            title: `${title} ${RUN}`,
            category: "music",
            citySlug: "bengaluru",
            dateLabel: "Sat, 27 Nov 2027 • 8:00 PM",
            startsAt: "2027-11-27T14:30:00.000Z",
            endsAt: "2027-11-27T21:00:00.000Z",
            lifecycleStatus: "PUBLISHED",
            summary: "R2 CRM test event.",
            tiers: [{ sectionId: "sec-ga", name: "GA", description: "General admission", priceInr: 500, totalQuota: 50000, maxPerOrder: 10 }]
          },
          OWNER
        );
        if (past) {
          await pool.query(
            `UPDATE events SET starts_at = NOW() - INTERVAL '30 days', ends_at = NOW() - INTERVAL '29 days' WHERE id = $1`,
            [evt.id]
          );
        }
        return { id: evt.id, slug: evt.slug, title: evt.title, tierId: evt.tiers[0]!.id };
      };
      const evPast = await mkEvent(ORG_A, "R2 Past", true);
      const evFuture = await mkEvent(ORG_A, "R2 Future", false);
      const evB = await mkEvent(ORG_B, "R2 Org B", false);
      const evL = await mkEvent(ORG_L, "R2 Large", false);

      // ── Users and sessions ────────────────────────────────────────────────────────────
      const mkUser = async (
        label: string,
        phone: string,
        roles: Array<[string, string | null, string | null]>,
        opts: { email?: string; name?: string; status?: string } = {}
      ) => {
        const userId = id(`usr-${label}`);
        await pool.query(
          `INSERT INTO users (id, email, full_name, phone, phone_verified_at, status) VALUES ($1, $2, $3, $4, NOW(), $5)`,
          [userId, opts.email ?? null, opts.name ?? `R2 ${label}`, `+91${phone}`, opts.status ?? "ACTIVE"]
        );
        for (const [role, org, eventId] of roles) {
          await pool.query(
            `INSERT INTO role_assignments (id, user_id, role, organization_id, event_id) VALUES ($1, $2, $3, $4, $5)`,
            [id("ra"), userId, role, org, eventId]
          );
        }
        const token = crypto.randomBytes(24).toString("hex");
        await pool.query(
          `INSERT INTO sessions (id, user_id, token_hash, expires_at) VALUES ($1, $2, $3, NOW() + INTERVAL '1 hour')`,
          [id("ses"), userId, hashSessionToken(token)]
        );
        return { userId, token };
      };
      const owner = await mkUser("owner", mob(901), [["organiser_owner", ORG_A, null]]);
      const admin = await mkUser("admin", mob(902), [["organiser_admin", ORG_A, null]]);
      const evMgr = await mkUser("evmgr", mob(903), [["event_manager", ORG_A, null]]);
      const evMgrScoped = await mkUser("evmgr-scoped", mob(904), [["event_manager", ORG_A, evFuture.id]]);
      const boxOffice = await mkUser("boxoffice", mob(905), [["box_office", ORG_A, null]]);
      const checkin = await mkUser("checkin", mob(906), [["checkin_staff", ORG_A, evPast.id]]);
      const venueMgr = await mkUser("venue", mob(907), [["venue_manager", ORG_A, null]]);
      const promoter = await mkUser("promoter", mob(908), [["promoter_partner", ORG_A, null]]);
      const ownerB = await mkUser("owner-b", mob(909), [["organiser_owner", ORG_B, null]]);
      const superAdmin = await mkUser("super", mob(910), [["platform_super_admin", null, null]]);
      const platformOps = await mkUser("ops", mob(911), [["platform_operations", null, null]]);
      const suspendedOwner = await mkUser("suspended", mob(912), [["organiser_owner", ORG_A, null]], { status: "SUSPENDED" });
      const ownerL = await mkUser("owner-l", mob(913), [["organiser_owner", ORG_L, null]]);

      // ── Purchases ─────────────────────────────────────────────────────────────────────
      const booking = async (o: {
        org: string;
        ev: { id: string; slug: string; title: string; tierId: string };
        status: string;
        total: number;
        daysAgo: number;
        name: string;
        email?: string;
        phone?: string | null;
        userId?: string | null;
        submittedRef?: string;
        promoterId?: string;
        tickets?: Array<{ checkedIn: boolean }>;
      }) => {
        const bid = id("bk");
        const ref = `R2${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
        await pool.query(
          `INSERT INTO bookings (id, reference_code, attendee_email, attendee_name, attendee_phone, event_id, event_slug, event_title,
             venue_name, date_label, subtotal_inr, discount_inr, convenience_fee_inr, gst_inr, total_inr, status, payment_status,
             payment_channel, organization_id, user_id, payment_submitted_at, payment_submitted_ref, promoter_id, created_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'Skyline','Sat',$9,0,0,0,$9,$10,$11,'ORGANISER_UPI',$12,$13,
             CASE WHEN $14::text IS NULL THEN NULL ELSE NOW() - make_interval(days => $15) + INTERVAL '1 minute' END,
             $14, $16, NOW() - make_interval(days => $15))`,
          [
            bid,
            ref,
            o.email ?? "",
            o.name,
            o.phone ?? null,
            o.ev.id,
            o.ev.slug,
            o.ev.title,
            o.total,
            o.status,
            o.status === "CONFIRMED" ? "CONFIRMED" : "PENDING",
            o.org,
            o.userId ?? null,
            o.submittedRef ?? null,
            o.daysAgo,
            o.promoterId ?? null
          ]
        );
        for (const tk of o.tickets ?? []) {
          await pool.query(
            `INSERT INTO tickets (id, booking_id, event_id, tier_id, tier_name, holder_name, holder_email, ticket_code, qr_token, status, checked_in_at)
             VALUES ($1,$2,$3,$4,'GA',$5,'',$6,$7,$8,$9)`,
            [
              id("tk"),
              bid,
              o.ev.id,
              o.ev.tierId,
              o.name,
              id("TC"),
              id("qr"),
              tk.checkedIn ? "USED" : "VALID",
              tk.checkedIn ? new Date(Date.now() - 29 * 86_400_000).toISOString() : null
            ]
          );
        }
        return { id: bid, ref };
      };

      const promoterId = id("prm");
      await pool.query(
        `INSERT INTO promoters (id, organization_id, name, email, referral_code) VALUES ($1, $2, 'Priya Influencer', 'p@r2.test', $3)`,
        [promoterId, ORG_A, `R2REF${RUN}`]
      );

      const c1 = await mkUser("asha", mob(1), [], { name: "Asha Rao", email: `asha-${RUN}@r2.test` });
      const T1 = await booking({ org: ORG_A, ev: evPast, status: "CONFIRMED", total: 1000, daysAgo: 61, name: "Asha Rao", userId: c1.userId, tickets: [{ checkedIn: true }, { checkedIn: false }] });
      const T2 = await booking({ org: ORG_A, ev: evFuture, status: "CONFIRMED", total: 1500, daysAgo: 5, name: "Asha Rao", userId: c1.userId, promoterId, tickets: [{ checkedIn: false }] });
      const planId = id("plan");
      await pool.query(
        `INSERT INTO membership_plans (id, organization_id, slug, name, description, price_inr, private_invite_url)
         VALUES ($1, $2, $1, 'R2 Club Pass', 'Monthly club pass', 500, 'https://example.test/invite')`,
        [planId, ORG_A]
      );
      const pass = async (o: { status: string; amount: number | null; daysAgo: number; started: boolean; name: string; phone: string; userId?: string }) => {
        const mid = id("mem");
        await pool.query(
          `INSERT INTO memberships (id, plan_id, organization_id, reference_code, member_name, member_email, member_phone, status, amount_inr,
             starts_at, user_id, created_at)
           VALUES ($1,$2,$3,$4,$5,'',$6,$7,$8, CASE WHEN $9 THEN NOW() - make_interval(days => $10) ELSE NULL END, $11, NOW() - make_interval(days => $10))`,
          [mid, planId, ORG_A, `R2P${crypto.randomBytes(4).toString("hex")}`, o.name, o.phone, o.status, o.amount, o.started, o.daysAgo, o.userId ?? null]
        );
        return mid;
      };
      await pass({ status: "ACTIVE", amount: 500, daysAgo: 3, started: true, name: "Asha Rao", phone: `+91${mob(1)}`, userId: c1.userId });

      await booking({ org: ORG_A, ev: evFuture, status: "AWAITING_PAYMENT_VERIFICATION", total: 800, daysAgo: 2, name: "Bilal Khan", email: `bilal-${RUN}@r2.test`, phone: `${mob(2).slice(0, 5)} ${mob(2).slice(5)}`, submittedRef: "UTR123456789012" });
      const T5 = await booking({ org: ORG_A, ev: evPast, status: "REFUNDED", total: 700, daysAgo: 10, name: "Chitra Iyer", phone: `+91 ${mob(3).slice(0, 5)} ${mob(3).slice(5)}` });
      await pool.query(
        `INSERT INTO refund_requests (id, booking_id, organization_id, amount_inr, reason, status, created_at, updated_at)
         VALUES ($1, $2, $3, 700, 'Cannot attend', 'REFUNDED', NOW() - INTERVAL '9 days', NOW() - INTERVAL '8 days')`,
        [id("rf"), T5.id, ORG_A]
      );
      const tripId = id("trip");
      await pool.query(
        `INSERT INTO trips (id, organization_id, slug, title, destination, city_slug, departure_label, return_label, price_inr, advance_inr,
           total_seats, remaining_seats, summary)
         VALUES ($1, $2, $1, 'R2 Gokarna Trip', 'Gokarna', 'bengaluru', 'Fri', 'Sun', 6000, 2000, 20, 19, 'Weekend trip')`,
        [tripId, ORG_A]
      );
      await pool.query(
        `INSERT INTO trip_bookings (id, trip_id, organization_id, reference_code, traveller_name, traveller_email, traveller_phone,
           pickup_point_id, pickup_point_label, seats, total_inr, advance_inr, paid_inr, balance_inr, approval_status, payment_status,
           boarded, boarded_at, created_at)
         VALUES ($1, $2, $3, $4, 'Chitra Iyer', '', $5, 'pp1', 'Indiranagar', 1, 6000, 2000, 2000, 4000, 'APPROVED', 'ADVANCE_PAID',
           TRUE, NOW() - INTERVAL '6 days', NOW() - INTERVAL '8 days')`,
        [id("tb"), tripId, ORG_A, `R2T${crypto.randomBytes(4).toString("hex")}`, `0${mob(3)}`]
      );
      const FORMULA_NAME = '=HYPERLINK("http://evil.test","x")';
      await booking({ org: ORG_A, ev: evPast, status: "CONFIRMED", total: 1200, daysAgo: 40, name: FORMULA_NAME, email: `dev-${RUN}@r2.test`, phone: `+91${mob(4)}`, tickets: [{ checkedIn: false }] });
      await pass({ status: "EXPIRED", amount: null, daysAgo: 100, started: true, name: "Esha Legacy", phone: `+91${mob(5)}` });
      await booking({ org: ORG_A, ev: evFuture, status: "CONFIRMED_DEMO", total: 900, daysAgo: 1, name: "Farid Demo", phone: `+91${mob(6)}` });
      await booking({ org: ORG_A, ev: evFuture, status: "CONFIRMED", total: 0, daysAgo: 1, name: "Gita Free", phone: `+91${mob(7)}` });
      // Asha also buys from org B; org B has its own customer too.
      await booking({ org: ORG_B, ev: evB, status: "CONFIRMED", total: 9999, daysAgo: 4, name: "Asha Rao", userId: c1.userId });
      await booking({ org: ORG_B, ev: evB, status: "CONFIRMED", total: 4321, daysAgo: 4, name: "Zed OnlyB", phone: `+91${mob(8)}` });

      // Communications: one org-A message and consent for Asha; one org-B message to the same phone.
      for (const [org, purpose] of [
        [ORG_A, "TRANSACTIONAL"],
        [ORG_B, "MARKETING"]
      ]) {
        await pool.query(
          `INSERT INTO communication_outbox (id, organization_id, recipient_phone, recipient_name, purpose, rendered_body, idempotency_key, status, sent_at)
           VALUES ($1, $2, $3, 'Asha', $4, 'Your tickets are ready', $5, 'SENT', NOW() - INTERVAL '4 days')`,
          [id("ob"), org, `+91${mob(1)}`, purpose, id("idem")]
        );
      }
      await pool.query(
        `INSERT INTO communication_consents (id, organization_id, phone, channel, purpose, status, source, consented_at)
         VALUES ($1, $2, $3, 'WHATSAPP', 'MARKETING', 'OPTED_IN', 'CHECKOUT', NOW() - INTERVAL '5 days')`,
        [id("cc"), ORG_A, `+91${mob(1)}`]
      );

      // ── Helpers ───────────────────────────────────────────────────────────────────────
      const get = (path: string, token?: string) =>
        new Request(`http://localhost${path}`, { headers: token ? { authorization: `Bearer ${token}` } : {} });
      const list = async (token: string | undefined, qs: string, org = ORG_A) => {
        const res = await handleCustomersList(get(`/api/organiser/customers?organizationId=${org}${qs}`, token));
        return { status: res.status, body: (await res.json()) as Json, headers: res.headers };
      };
      const detail = async (token: string | undefined, customerId: string, org = ORG_A) => {
        const res = await handleCustomerDetail(get(`/api/organiser/customers/${customerId}?organizationId=${org}`, token), customerId);
        return { status: res.status, body: (await res.json()) as Json };
      };
      const metrics = async (token: string | undefined, qs = "", org = ORG_A) => {
        const res = await handleCustomerMetrics(get(`/api/organiser/customers/metrics?organizationId=${org}${qs}`, token));
        return { status: res.status, body: (await res.json()) as Json };
      };
      const exportCsv = async (token: string | undefined, qs = "", org = ORG_A) => {
        const res = await handleCustomersExport(get(`/api/organiser/customers/export?organizationId=${org}${qs}`, token));
        return { status: res.status, text: await res.text(), headers: res.headers };
      };
      const byName = (rows: Json[], name: string) => rows.find((r) => r.name === name);
      const all = await list(owner.token, "&pageSize=100");
      assert.equal(all.status, 200, JSON.stringify(all.body));
      const cid = (name: string) => byName(all.body.customers, name)!.customerId as string;
      const auditCount = async (action: string, targetLike: string) =>
        Number(
          (await pool.query(`SELECT COUNT(*)::int AS n FROM audit_logs WHERE action = $1 AND target_id LIKE $2`, [action, targetLike])).rows[0].n
        );

      await t.test("T1 owner: full list with raw contact, org-B purchases excluded, identities merged", () => {
        const b = all.body;
        assert.equal(b.total, 7);
        assert.equal(all.headers.get("cache-control"), "no-store");
        assert.deepEqual(b.capabilities, { canViewContact: true, canViewPaymentRef: true, canExport: true, eventScoped: false });
        const asha = byName(b.customers, "Asha Rao")!;
        assert.equal(asha.verifiedPurchases, 3);
        assert.equal(asha.verifiedValueInr, 3000, "org B's ₹9999 is not in org A's view");
        assert.deepEqual(asha.productKinds, ["PASS", "TICKET"]);
        assert.equal(asha.registered, true);
        assert.equal(asha.phone, `+91${mob(1)}`);
        const chitra = byName(b.customers, "Chitra Iyer")!;
        assert.deepEqual(chitra.productKinds, ["TICKET", "TRIP"], "'+91 9xxxx xxxxx' and '09xxxxxxxxx' are one customer");
        assert.equal(chitra.refundedPurchases, 1);
        assert.equal(chitra.verifiedValueInr, 2000);
        const bilal = byName(b.customers, "Bilal Khan")!;
        assert.equal(bilal.verifiedPurchases, 0, "a submitted UTR is not a verified payment");
        assert.equal(bilal.latestPaymentState, "AWAITING_VERIFICATION");
        assert.equal(byName(b.customers, "Esha Legacy")!.valueUnavailablePurchases, 1);
        assert.equal(byName(b.customers, "Farid Demo")!.latestPaymentState, "DEMO");
        assert.equal(byName(b.customers, "Gita Free")!.latestPaymentState, "FREE");
        assert.equal(byName(b.customers, "Zed OnlyB"), undefined);
        assert.match(asha.customerId, /^c_[0-9a-f]{20}$/);
      });

      await t.test("T1/T13/T14 owner detail: history, UTR, refunds, check-in, attribution, comms, timeline, audit", async () => {
        const d = await detail(owner.token, cid("Asha Rao"));
        assert.equal(d.status, 200);
        assert.equal(d.body.purchases.length, 3, "only org A purchases");
        assert.ok(!d.body.purchases.some((p: Json) => p.amountInr === 9999));
        const t1 = d.body.purchases.find((p: Json) => p.purchaseId === T1.id);
        assert.equal(t1.tickets.length, 2);
        assert.equal(t1.tickets.filter((x: Json) => x.checkedInAt).length, 1);
        const t2 = d.body.purchases.find((p: Json) => p.purchaseId === T2.id);
        assert.equal(t2.attribution.promoterName, "Priya Influencer");
        assert.equal(d.body.communications.length, 1, "org B's message to the same phone is not shown");
        assert.equal(d.body.communications[0].purpose, "TRANSACTIONAL");
        assert.equal(d.body.customer.consent[0].status, "OPTED_IN");
        assert.ok(d.body.customer.registeredAt);
        assert.ok(d.body.timeline.some((e: Json) => e.type === "CHECKED_IN"));
        assert.ok(d.body.timeline.some((e: Json) => e.type === "MESSAGE_SENT"));
        assert.equal(await auditCount("CRM_CUSTOMER_VIEWED", `${ORG_A}:${cid("Asha Rao")}`), 1);

        const b = await detail(owner.token, cid("Bilal Khan"));
        const t3 = b.body.purchases[0];
        assert.equal(t3.paymentRef, "UTR123456789012");
        assert.equal(t3.paymentState, "AWAITING_VERIFICATION");
        assert.ok(b.body.timeline.some((e: Json) => e.type === "PAYMENT_SUBMITTED" && /not verified/.test(e.label)));
        assert.ok(!b.body.timeline.some((e: Json) => e.type === "PAYMENT_VERIFIED"));

        const c = await detail(owner.token, cid("Chitra Iyer"));
        const t5 = c.body.purchases.find((p: Json) => p.purchaseId === T5.id);
        assert.equal(t5.refunds.length, 1);
        assert.equal(t5.refunds[0].status, "REFUNDED");
        assert.ok(c.body.timeline.some((e: Json) => e.type === "REFUND_REQUESTED"));
        assert.ok(c.body.timeline.some((e: Json) => e.type === "REFUND_UPDATED"));
        assert.ok(c.body.timeline.some((e: Json) => e.type === "TRIP_BOARDED"));
      });

      await t.test("T2 admin: same capabilities as owner", async () => {
        const r = await list(admin.token, "");
        assert.equal(r.status, 200);
        assert.equal(r.body.total, 7);
        assert.equal(r.body.capabilities.canExport, true);
        assert.equal(r.body.capabilities.canViewContact, true);
        assert.equal((await exportCsv(admin.token)).status, 200);
      });

      await t.test("T3 event manager (org-wide): masked contact, no UTR, export forbidden", async () => {
        const r = await list(evMgr.token, "&pageSize=100");
        assert.equal(r.status, 200);
        assert.equal(r.body.total, 7);
        assert.deepEqual(r.body.capabilities, { canViewContact: false, canViewPaymentRef: false, canExport: false, eventScoped: false });
        const asha = byName(r.body.customers, "Asha Rao")!;
        assert.match(asha.phone, /•••••/);
        assert.notEqual(asha.phone, `+91${mob(1)}`);
        assert.match(asha.email, /\*\*\*/);
        assert.ok(!JSON.stringify(r.body).includes(mob(1)), "no raw phone anywhere in the payload");
        const d = await detail(evMgr.token, cid("Bilal Khan"));
        assert.equal(d.status, 200);
        assert.ok(!("paymentRef" in d.body.purchases[0]), "UTR key is absent, not just null");
        assert.ok(!JSON.stringify(d.body).includes("UTR123456789012"));
        assert.equal((await exportCsv(evMgr.token)).status, 403);
        // Search by phone digits still works server-side without returning the number.
        const s = await list(evMgr.token, `&q=${mob(2).slice(-6)}`);
        assert.equal(s.body.total, 1);
        assert.ok(!JSON.stringify(s.body).includes(mob(2)));
      });

      await t.test("T4 event manager scoped to one event: only that event's customers; others 404", async () => {
        const r = await list(evMgrScoped.token, "&pageSize=100");
        assert.equal(r.status, 200);
        assert.equal(r.body.capabilities.eventScoped, true);
        const names = r.body.customers.map((c: Json) => c.name).sort();
        assert.deepEqual(names, ["Asha Rao", "Bilal Khan", "Farid Demo", "Gita Free"]);
        assert.equal(byName(r.body.customers, "Asha Rao")!.verifiedValueInr, 1500, "only the in-scope event's purchase counts");
        assert.equal((await detail(evMgrScoped.token, cid("Chitra Iyer"))).status, 404);
        assert.equal((await detail(evMgrScoped.token, cid("Asha Rao"))).body.purchases.length, 1);
        assert.equal((await metrics(evMgrScoped.token)).status, 200);
      });

      await t.test("T5 staff, venue and promoter roles: 403 on every endpoint", async () => {
        for (const u of [boxOffice, checkin, venueMgr, promoter]) {
          assert.equal((await list(u.token, "")).status, 403);
          assert.equal((await detail(u.token, cid("Asha Rao"))).status, 403);
          assert.equal((await metrics(u.token)).status, 403);
          assert.equal((await exportCsv(u.token)).status, 403);
        }
      });

      await t.test("T6 super admin: any org, every access audited; platform operations denied", async () => {
        const before = await auditCount("CRM_PLATFORM_ACCESS", ORG_A);
        const r = await list(superAdmin.token, "");
        assert.equal(r.status, 200);
        assert.equal(r.body.total, 7);
        assert.equal(await auditCount("CRM_PLATFORM_ACCESS", ORG_A), before + 1);
        await metrics(superAdmin.token);
        assert.equal(await auditCount("CRM_PLATFORM_ACCESS", ORG_A), before + 2);
        const d = await detail(superAdmin.token, cid(FORMULA_NAME));
        assert.equal(d.status, 200);
        assert.equal((await list(superAdmin.token, "", `org-missing-${RUN}`)).status, 404);
        assert.equal((await list(platformOps.token, "")).status, 403);
      });

      await t.test("T7/T8 cross-tenant: other org's owner 403; other org's customer id 404; shared customer isolated", async () => {
        assert.equal((await list(ownerB.token, "")).status, 403);
        assert.equal((await detail(ownerB.token, cid("Asha Rao"))).status, 403);
        assert.equal((await metrics(ownerB.token)).status, 403);
        assert.equal((await exportCsv(ownerB.token)).status, 403);
        const bList = await list(ownerB.token, "", ORG_B);
        const zedId = byName(bList.body.customers, "Zed OnlyB")!.customerId;
        assert.equal((await detail(owner.token, zedId)).status, 404, "B's customer under A's org id is not found");
        const ashaInB = byName(bList.body.customers, "Asha Rao")!;
        assert.equal(ashaInB.customerId, cid("Asha Rao"), "same person, same opaque id across orgs");
        assert.equal(ashaInB.verifiedValueInr, 9999, "B sees only B's purchase");
        const dB = await detail(ownerB.token, ashaInB.customerId, ORG_B);
        assert.equal(dB.body.purchases.length, 1);
        assert.equal(dB.body.communications[0].purpose, "MARKETING");
        assert.equal(dB.body.customer.consent.length, 0, "org A's consent is not visible to org B");
        assert.equal((await detail(owner.token, "c_00000000000000000000")).status, 404);
        assert.equal((await detail(owner.token, "../../etc")).status, 404);
      });

      await t.test("T9 suspended user 403; suspended organisation 403 for owner, allowed for super admin", async () => {
        const r = await list(suspendedOwner.token, "");
        assert.equal(r.status, 403);
        await pool.query(`UPDATE organizations SET approval_status = 'SUSPENDED' WHERE id = $1`, [ORG_A]);
        try {
          const o = await list(owner.token, "");
          assert.equal(o.status, 403);
          assert.match(o.body.error, /suspended/i);
          assert.equal((await exportCsv(owner.token)).status, 403);
          assert.equal((await list(superAdmin.token, "")).status, 200);
        } finally {
          await pool.query(`UPDATE organizations SET approval_status = 'APPROVED' WHERE id = $1`, [ORG_A]);
        }
      });

      await t.test("T10 unauthenticated: 401 everywhere", async () => {
        assert.equal((await list(undefined, "")).status, 401);
        assert.equal((await detail(undefined, cid("Asha Rao"))).status, 401);
        assert.equal((await metrics(undefined)).status, 401);
        assert.equal((await exportCsv(undefined)).status, 401);
        assert.equal((await list("not-a-real-token", "")).status, 401);
      });

      await t.test("T11 search, filters and sort", async () => {
        const names = async (qs: string) => (await list(owner.token, `${qs}&pageSize=100`)).body.customers.map((c: Json) => c.name).sort();
        assert.deepEqual(await names("&q=bilal"), ["Bilal Khan"]);
        assert.deepEqual(await names(`&q=${mob(2).slice(-6)}`), ["Bilal Khan"]);
        assert.deepEqual(await names(`&q=${T5.ref}`), ["Chitra Iyer"]);
        assert.deepEqual(await names(`&q=dev-${RUN}`), [FORMULA_NAME]);
        assert.deepEqual(await names("&q=%25%25"), [], "LIKE wildcards in the query are literal");
        assert.deepEqual(await names("&paymentState=AWAITING_VERIFICATION"), ["Bilal Khan"]);
        assert.deepEqual(await names("&productKind=TRIP"), ["Chitra Iyer"]);
        assert.deepEqual(await names("&productKind=PASS"), ["Asha Rao", "Esha Legacy"]);
        assert.deepEqual(await names(`&eventId=${evPast.id}`), [FORMULA_NAME, "Asha Rao", "Chitra Iyer"].sort());
        assert.deepEqual(await names("&bookingStatus=REFUNDED"), ["Chitra Iyer"]);
        const today = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
        const weekAgo = new Date(Date.now() + 5.5 * 3_600_000 - 7 * 86_400_000).toISOString().slice(0, 10);
        assert.deepEqual(await names(`&from=${weekAgo}&to=${today}`), ["Asha Rao", "Bilal Khan", "Farid Demo", "Gita Free"]);
        assert.deepEqual(await names(`&from=${weekAgo}&to=${today}&paymentState=VERIFIED`), ["Asha Rao"]);
        const byValue = (await list(owner.token, "&sort=value&pageSize=2")).body.customers.map((c: Json) => c.name);
        assert.deepEqual(byValue, ["Asha Rao", "Chitra Iyer"]);
        for (const bad of ["&paymentState=PAID", "&productKind=CAR", "&from=2026-13-01", "&q=a", "&sort=evil", `&from=${today}&to=${weekAgo}`, "&bookingStatus=x;drop"]) {
          assert.equal((await list(owner.token, bad)).status, 400, bad);
        }
      });

      await t.test("T12 pagination is bounded and stable", async () => {
        const p1 = await list(owner.token, "&pageSize=3&page=1");
        const p3 = await list(owner.token, "&pageSize=3&page=3");
        const p4 = await list(owner.token, "&pageSize=3&page=4");
        assert.equal(p1.body.customers.length, 3);
        assert.equal(p3.body.customers.length, 1);
        assert.equal(p4.body.customers.length, 0);
        assert.equal(p1.body.total, 7);
        assert.equal(p4.body.total, 7, "past the last page still reports the true total");
        const ids = new Set([...p1.body.customers, ...(await list(owner.token, "&pageSize=3&page=2")).body.customers, ...p3.body.customers].map((c: Json) => c.customerId));
        assert.equal(ids.size, 7, "pages do not overlap");
        assert.equal((await list(owner.token, "&pageSize=101")).status, 400);
        assert.equal((await list(owner.token, "&page=0")).status, 400);
        assert.equal((await list(owner.token, "&page=401")).status, 400);
      });

      await t.test("T18 metrics: exact values; null (unavailable) distinct from 0", async () => {
        const m = await metrics(owner.token);
        assert.equal(m.status, 200, JSON.stringify(m.body));
        const b = m.body;
        assert.equal(b.payingCustomersAllTime, 4);
        assert.equal(b.payingCustomersInPeriod, 2);
        assert.equal(b.firstTimeCustomers, 1);
        assert.equal(b.returningCustomers, 1);
        assert.equal(b.repeatCustomers, 1);
        assert.equal(b.repeatRate, 0.25);
        assert.equal(b.averageOrderValueInr, 1333, "(1500 + 500 + 2000) / 3");
        assert.equal(b.purchaseFrequency, 1.5);
        assert.equal(b.historicalValuePerCustomerInr, 1550, "(1000+1500+500+2000+1200) / 4; legacy null pass excluded");
        assert.equal(b.valueUnavailablePurchases, 1);
        assert.equal(b.retentionRate, 0, "Dev paid in the previous period and not in this one");
        assert.equal(b.refundRate, 0.5);
        assert.equal(b.attendanceRate, 0.3333);
        assert.equal(b.eventsAttendedPerCustomer, 0.5);
        assert.equal(b.totalCustomers, 7);
        const seg = Object.fromEntries(b.segments.map((s: Json) => [s.key, s.count]));
        assert.deepEqual(seg, { first_time: 3, repeat: 1, lapsed: 1, never_paid: 3, refunded: 1, registered: 1, guest: 6 });
        assert.ok(b.definitions.historicalValuePerCustomerInr.includes("not a prediction"));

        const empty = await metrics(ownerL.token, "", ORG_L);
        assert.equal(empty.status, 200);
        assert.equal(empty.body.payingCustomersAllTime, 0);
        assert.equal(empty.body.averageOrderValueInr, null);
        assert.equal(empty.body.repeatRate, null);
        assert.equal(empty.body.retentionRate, null);
        assert.equal(empty.body.attendanceRate, null);
        assert.equal((await metrics(owner.token, "&from=2026-01-01&to=2025-01-01")).status, 400);
      });

      await t.test("T15 export: CSV shape, formula neutralised, UTR gated, audited", async () => {
        const before = await auditCount("CRM_CUSTOMERS_EXPORTED", ORG_A);
        const r = await exportCsv(owner.token);
        assert.equal(r.status, 200);
        assert.equal(r.headers.get("content-type"), "text/csv; charset=utf-8");
        assert.equal(r.headers.get("cache-control"), "no-store");
        assert.match(r.headers.get("content-disposition") ?? "", /attachment; filename="nightlifez-.*-customers-\d{8}\.csv"/);
        const lines = r.text.trimEnd().split("\r\n");
        assert.equal(lines.length, 8, "header + 7 customers");
        assert.match(lines[0], /^"CustomerId","Name","Phone","Email"/);
        const devLine = lines.find((l) => l.includes("HYPERLINK"))!;
        assert.ok(devLine.includes(`"'=HYPERLINK(""http://evil.test"",""x"")"`), devLine);
        assert.ok(r.text.includes(`"+91${mob(1)}"`), "owner export carries raw phone, unprefixed");
        assert.ok(!r.text.includes("Zed OnlyB"), "no org B data");
        assert.equal(await auditCount("CRM_CUSTOMERS_EXPORTED", ORG_A), before + 1);

        const p = await exportCsv(owner.token, "&type=purchases&paymentState=VERIFIED");
        const pl = p.text.trimEnd().split("\r\n");
        assert.ok(pl[0].includes('"PaymentRef"'));
        assert.equal(pl.length, 1 + 6, "6 verified purchases in org A (incl. the legacy pass with no amount)");
        const all = await exportCsv(owner.token, "&type=purchases");
        assert.ok(all.text.includes("UTR123456789012"));
        assert.equal(await auditCount("CRM_PURCHASES_EXPORTED", ORG_A), 2);
        const filtered = await exportCsv(owner.token, "&q=bilal&type=purchases");
        assert.equal(filtered.text.trimEnd().split("\r\n").length, 2);
        assert.equal((await exportCsv(owner.token, "&type=everything")).status, 400);
      });

      await t.test("T19 legacy CRM no longer maps another account's phone by typed email (finding S1)", async () => {
        const victim = await mkUser("victim", mob(950), [], { email: `victim-${RUN}@r2.test`, name: "Victim Elsewhere" });
        await booking({ org: ORG_A, ev: evFuture, status: "CONFIRMED", total: 100, daysAgo: 1, name: "Typed By Organiser", email: `victim-${RUN}@r2.test`, phone: null });
        const data = await getOrganizerCrmProfiles({ organizationId: ORG_A, includeRawPii: true });
        const prof = data.profiles.find((p) => p.rawEmail === `victim-${RUN}@r2.test`);
        assert.ok(prof, "the guest booking still appears");
        assert.equal(prof!.rawPhone ?? null, null, "the victim's phone must not leak into org A");
        assert.ok(!JSON.stringify(data).includes(mob(950)));
        void victim;
      });

      await t.test("T16/T17 large dataset (12,000 purchases, 4,000 customers): bounded, fast, export capped, concurrent", async () => {
        await pool.query(
          `INSERT INTO bookings (id, reference_code, attendee_email, attendee_name, attendee_phone, event_id, event_slug, event_title,
             venue_name, date_label, subtotal_inr, discount_inr, convenience_fee_inr, gst_inr, total_inr, status, payment_status,
             payment_channel, organization_id, created_at)
           SELECT 'bk-l-' || $1 || '-' || g, 'RL' || $1 || g, 'l' || (g % 4000) || '@r2l.test', 'Large ' || (g % 4000),
             '+91' || $2 || lpad((g % 4000)::text, 4, '0'), $3, $4, $5, 'Skyline', 'Sat', 100 + (g % 7) * 50, 0, 0, 0,
             100 + (g % 7) * 50, CASE WHEN g % 5 = 0 THEN 'AWAITING_PAYMENT_VERIFICATION' ELSE 'CONFIRMED' END, 'CONFIRMED',
             'ORGANISER_UPI', $6, NOW() - make_interval(mins => g)
           FROM generate_series(1, 12000) g`,
          [RUN, `8${BASE.slice(0, 5)}`, evL.id, evL.slug, evL.title, ORG_L]
        );
        const time = async <T>(fn: () => Promise<T>) => {
          const s = performance.now();
          const v = await fn();
          return { v, ms: performance.now() - s };
        };
        await list(ownerL.token, "", ORG_L); // warm
        const l = await time(() => list(ownerL.token, "&pageSize=100", ORG_L));
        assert.equal(l.v.status, 200);
        assert.equal(l.v.body.total, 4000);
        assert.equal(l.v.body.customers.length, 100);
        const s = await time(() => list(ownerL.token, "&q=Large 12&sort=value", ORG_L));
        assert.equal(s.v.status, 200);
        const m = await time(() => metrics(ownerL.token, "", ORG_L));
        assert.equal(m.v.status, 200);
        assert.equal(m.v.body.totalCustomers, 4000);
        const d = await time(() => detail(ownerL.token, l.v.body.customers[0].customerId, ORG_L));
        assert.equal(d.v.status, 200);
        assert.equal(d.v.body.purchases.length, 3, "12000 / 4000 purchases each");
        console.log(`[r2-scale] list ${l.ms.toFixed(0)}ms, search ${s.ms.toFixed(0)}ms, metrics ${m.ms.toFixed(0)}ms, detail ${d.ms.toFixed(0)}ms`);
        assert.ok(l.ms < 1500, `list p50 target 1.5 s (got ${l.ms.toFixed(0)} ms)`);
        assert.ok(d.ms < 1000, `detail target 1 s (got ${d.ms.toFixed(0)} ms)`);
        assert.ok(m.ms < 3000, `metrics within 3 s (got ${m.ms.toFixed(0)} ms)`);

        const over = await exportCsv(ownerL.token, "&type=purchases", ORG_L);
        assert.equal(over.status, 422, "12,000 purchase rows exceed the 10,000 cap");
        assert.match(over.text, /Narrow the filters/);
        const ok = await exportCsv(ownerL.token, "", ORG_L);
        assert.equal(ok.status, 200, "4,000 customer rows fit");
        assert.equal(ok.text.trimEnd().split("\r\n").length, 4001);

        const totals = await Promise.all(Array.from({ length: 20 }, (_, i) => list(ownerL.token, `&page=${(i % 5) + 1}`, ORG_L)));
        assert.ok(totals.every((x) => x.status === 200 && x.body.total === 4000), "20 concurrent lists agree");
      });
    } finally {
      await resetPoolForTests();
      if (prevDb === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = prevDb;
      if (prevAuthSecret === undefined) delete process.env.NIGHTLIFEZ_AUTH_SECRET;
      else process.env.NIGHTLIFEZ_AUTH_SECRET = prevAuthSecret;
    }
  }
);
