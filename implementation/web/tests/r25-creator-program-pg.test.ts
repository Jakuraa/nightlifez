/**
 * R2.5 creator programme on PostgreSQL: links, codes, commission state machine, payouts, fraud flags,
 * tenant isolation, the CSV and the super-admin view. Runs only with TEST_DATABASE_URL pointing at an
 * isolated local database (the schema is dropped and rebuilt).
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";
import { hashSessionToken } from "../src/lib/auth.ts";
import { ensureSchemaBootstrapped } from "../src/lib/bootstrapDb.ts";
import {
  handleAdminCreatorsGet,
  handleCreatorPortalGet,
  handleCreatorPortalPost,
  handleCreatorRedirect,
  handleOrganiserCreatorsGet,
  handleOrganiserCreatorsPost
} from "../src/lib/creatorProgramHttp.ts";
import { getPool, resetPoolForTests } from "../src/lib/db.ts";
import { evaluateCommissionForBookingTx, upsertCampaign } from "../src/lib/growthEngineService.ts";
import { upsertOrganiserEvent } from "../src/lib/operationsStore.ts";
import {
  createUpiClaimToken,
  submitAttendeeUpiClaim,
  upsertOrganiserPaymentProfile,
  verifyOrganiserUpiPayment
} from "../src/lib/organiserPaymentService.ts";
import { createDemoBooking, createRefundRequest, decideRefundRequest } from "../src/lib/repository.ts";
import { reviewCreatorApplication, submitCreatorApplication } from "../src/lib/creatorService.ts";

const TEST_DB_URL = process.env.TEST_DATABASE_URL?.trim();
if (TEST_DB_URL) {
  const host = new URL(TEST_DB_URL).hostname;
  if (!["127.0.0.1", "localhost", ""].includes(host)) {
    throw new Error(`Refusing to run PG integration test against non-local host: ${host}`);
  }
}

const RUN = `${Date.now().toString(36)}${crypto.randomBytes(2).toString("hex")}`;
const ORG_A = `org-r25a-${RUN}`;
const ORG_B = `org-r25b-${RUN}`;
const SEED_ACTOR = { id: "usr-r25-seed", email: "seed@r25.test", role: "organiser_owner" };
const BASE = String(crypto.randomInt(100000, 999999));
const mob = (i: number) => `+919${BASE}${String(i).padStart(3, "0")}`;
const BROWSER_UA = "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36";
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

test(
  "R2.5 creator programme (Postgres)",
  { skip: !TEST_DB_URL ? "Set TEST_DATABASE_URL to an isolated test Postgres DB to run" : false },
  async (t) => {
    const saved = { ...process.env };
    for (const k of ["VERCEL", "VERCEL_ENV", "NIGHTLIFEZ_DEMO_MODE", "NIGHTLIFEZ_CREATOR_WHATSAPP_MODE", "WHATSAPP_TEST_RECIPIENTS"]) {
      delete process.env[k];
    }
    process.env.NIGHTLIFEZ_ENV = "test";
    process.env.DATABASE_URL = TEST_DB_URL;
    process.env.NIGHTLIFEZ_AUTH_SECRET = "pg-test-auth-secret-32-bytes-minimum";
    await resetPoolForTests();
    await getPool()!.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
    await resetPoolForTests();
    const pool = getPool()!;
    let seq = 0;
    const id = (p: string) => `${p}-${RUN}-${++seq}`;

    try {
      await ensureSchemaBootstrapped(pool);
      for (const [org, name] of [
        [ORG_A, "R25 Org A"],
        [ORG_B, "R25 Org B"]
      ]) {
        await pool.query(
          `INSERT INTO organizations (id, slug, name, legal_name, contact_email, city_slug, approval_status)
           VALUES ($1, $1, $2, $2, 'r25@nightlifez.test', 'bengaluru', 'APPROVED')`,
          [org, name]
        );
        await upsertOrganiserPaymentProfile(
          org,
          { upiEnabled: true, upiId: "nightlifez@okaxis", payeeDisplayName: name, paymentInstructions: "Pay via UPI." },
          SEED_ACTOR
        );
      }
      const mkEvent = async (org: string, title: string) => {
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
            summary: "R2.5 creator test event.",
            tiers: [{ sectionId: "sec-ga", name: "GA", description: "General admission", priceInr: 500, totalQuota: 5000, maxPerOrder: 10 }]
          },
          SEED_ACTOR
        );
        return { id: evt.id, slug: evt.slug, tierId: evt.tiers[0]!.id };
      };
      const evA = await mkEvent(ORG_A, "R25 A");
      const evB = await mkEvent(ORG_B, "R25 B");

      const mkUser = async (label: string, phone: string, roles: Array<[string, string | null]>) => {
        const userId = id(`usr-${label}`);
        await pool.query(
          `INSERT INTO users (id, email, full_name, phone, phone_verified_at, status) VALUES ($1, NULL, $2, $3, NOW(), 'ACTIVE')`,
          [userId, `R25 ${label}`, phone]
        );
        for (const [role, org] of roles) {
          await pool.query(`INSERT INTO role_assignments (id, user_id, role, organization_id) VALUES ($1, $2, $3, $4)`, [
            id("ra"),
            userId,
            role,
            org
          ]);
        }
        const token = crypto.randomBytes(24).toString("hex");
        await pool.query(`INSERT INTO sessions (id, user_id, token_hash, expires_at) VALUES ($1, $2, $3, NOW() + INTERVAL '1 hour')`, [
          id("ses"),
          userId,
          hashSessionToken(token)
        ]);
        return { userId, token, phone };
      };
      const ownerA = await mkUser("ownerA", mob(1), [["organiser_owner", ORG_A]]);
      const ownerB = await mkUser("ownerB", mob(2), [["organiser_owner", ORG_B]]);
      const evMgrA = await mkUser("evmgrA", mob(3), [["event_manager", ORG_A]]);
      const superAdmin = await mkUser("super", mob(4), [["platform_super_admin", null]]);
      const ops = await mkUser("ops", mob(5), [["platform_operations", null]]);
      const creator = await mkUser("creator", mob(10), []);
      const creatorB = await mkUser("creatorB", mob(11), []);

      const req = (path: string, token?: string, init: RequestInit = {}) =>
        new Request(`http://localhost${path}`, {
          ...init,
          headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(init.headers as Record<string, string>) }
        });
      const post = async (token: string, body: Json) => {
        const res = await handleOrganiserCreatorsPost(
          req("/api/organiser/creator-program", token, { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } })
        );
        return { status: res.status, body: (await res.json()) as Json };
      };
      const list = async (token: string, org = ORG_A) => {
        const res = await handleOrganiserCreatorsGet(req(`/api/organiser/creator-program?organizationId=${org}`, token));
        return { status: res.status, body: (await res.json()) as Json };
      };
      const portal = async (token: string) => {
        const res = await handleCreatorPortalGet(req("/api/creator/portal", token));
        return { status: res.status, body: (await res.json()) as Json };
      };
      const click = (parts: string[], ua = BROWSER_UA, cookie?: string) =>
        handleCreatorRedirect(req(`/r/${parts.join("/")}`, undefined, { headers: { "user-agent": ua, ...(cookie ? { cookie } : {}) } }), parts);
      const now = Date.now();
      const campaign = await upsertCampaign(
        {
          organizationId: ORG_A,
          name: "Launch weekend",
          eventIds: [evA.id],
          startsAt: new Date(now - 3600e3).toISOString(),
          endsAt: new Date(now + 10 * 86400e3).toISOString(),
          slug: "launch",
          commissionMode: "PERCENTAGE",
          commissionValue: 10,
          discountMode: "FLAT",
          discountValue: 100,
          briefText: "Post one story and one reel before Friday."
        },
        SEED_ACTOR
      );
      assert.equal(campaign.attributionWindowDays, 30, "R2.5 default window is 30 days");

      let promoterId = "";
      let code = "";
      await t.test("organiser invites a creator by WhatsApp number (dry-run message); handle rules enforced", async () => {
        for (const [handle, status] of [
          ["ab", 400],
          ["Bad Handle!", 400],
          ["admin", 400],
          ["x".repeat(31), 400]
        ] as const) {
          const r = await post(ownerA.token, { organizationId: ORG_A, action: "INVITE", campaignId: campaign.id, name: "Bad", phone: mob(90), handle });
          assert.equal(r.status, status, `handle ${handle}`);
        }
        const r = await post(ownerA.token, {
          organizationId: ORG_A,
          action: "INVITE",
          campaignId: campaign.id,
          name: "Priya Kapoor",
          phone: creator.phone,
          handle: "Priya_K"
        });
        assert.equal(r.status, 201, JSON.stringify(r.body));
        assert.equal(r.body.handle, "priya_k", "handles are stored lower-case");
        assert.equal(r.body.linkUrl, "http://localhost/r/priya_k/launch");
        assert.equal(r.body.whatsapp, "DRY_RUN", "live sends are off by default");
        promoterId = r.body.promoterId;
        code = r.body.referralCode;
        assert.match(code, /^PRIYAK/);
        const dup = await post(ownerA.token, { organizationId: ORG_A, action: "INVITE", campaignId: campaign.id, name: "Dup", phone: mob(91), handle: "priya_k" });
        assert.equal(dup.status, 409, "handles are unique");
        const offer = (await pool.query("SELECT * FROM offers WHERE event_id = $1 AND code = $2", [evA.id, code])).rows[0];
        assert.ok(offer, "creator code synced as an offer on every campaign event");
        assert.equal(offer.kind, "FLAT");
        assert.equal(Number(offer.discount_value), 100);
        assert.equal(offer.promoter_id, promoterId);
        const audit = await pool.query("SELECT after_json FROM audit_logs WHERE action = 'CREATOR_APPROVED_WHATSAPP' AND target_id = $1", [promoterId]);
        assert.equal(audit.rows[0]?.after_json?.outcome, "DRY_RUN");
        assert.equal(JSON.stringify(audit.rows[0]?.after_json).includes(creator.phone), false, "the audit never stores the full phone");
      });

      await t.test("WhatsApp test-recipient mode: only allowlisted numbers would be sent", async () => {
        const { creatorWhatsAppDecision } = await import("../src/lib/creatorProgramService.ts");
        assert.equal(creatorWhatsAppDecision(creator.phone, {}), "dry_run");
        assert.equal(creatorWhatsAppDecision(creator.phone, { NIGHTLIFEZ_CREATOR_WHATSAPP_MODE: "test", WHATSAPP_TEST_RECIPIENTS: mob(77) }), "dry_run");
        assert.equal(
          creatorWhatsAppDecision(creator.phone, { NIGHTLIFEZ_CREATOR_WHATSAPP_MODE: "test", WHATSAPP_TEST_RECIPIENTS: `${mob(77)}, ${creator.phone}` }),
          "test"
        );
      });

      await t.test("first run: the creator sees link, code and brief; dismissing it persists", async () => {
        const p = await portal(creator.token);
        assert.equal(p.status, 200, JSON.stringify(p.body));
        const me = p.body.creators[0];
        assert.equal(p.body.creators.length, 1);
        assert.equal(me.firstRun, true);
        assert.equal(me.code, code);
        assert.equal(me.primaryLinkUrl, "http://localhost/r/priya_k/launch");
        assert.equal(me.campaigns[0].brief, "Post one story and one reel before Friday.");
        assert.equal(me.campaigns[0].discount, "₹100 off for buyers");
        assert.equal(me.campaigns[0].commission, "10% of the net paid amount");
        assert.equal(me.kpis.clicks, 0, "a creator with a link has 0 clicks, not 'no data'");
        const res = await handleCreatorPortalPost(req("/api/creator/portal", creator.token, { method: "POST", body: JSON.stringify({ action: "ONBOARDED" }) }));
        assert.equal(res.status, 200);
        assert.equal((await portal(creator.token)).body.creators[0].firstRun, false);
      });

      let visitorCookie = "";
      await t.test("redirect: 302 with a 30-day first-party cookie and a server-side click; bots and unknown handles", async () => {
        const res = await click(["priya_k", "launch"]);
        assert.equal(res.status, 302);
        const loc = new URL(res.headers.get("location")!, "http://nlz.test");
        assert.equal(loc.pathname, `/events/${evA.slug}`);
        assert.equal(loc.searchParams.get("ref"), code);
        assert.equal(loc.searchParams.get("campaignId"), campaign.id);
        const cookies = res.headers.getSetCookie();
        const visitor = cookies.find((c) => c.startsWith("nlz_ref_visitor="))!;
        assert.ok(visitor, "visitor cookie set");
        assert.match(visitor, /Max-Age=2592000/, "30 days");
        assert.match(visitor, /HttpOnly/);
        assert.match(cookies.find((c) => c.startsWith("nlz_ref_code="))!, /Max-Age=2592000/);
        visitorCookie = visitor.split(";")[0]!;
        const touches = await pool.query("SELECT * FROM referral_touchpoints WHERE promoter_id = $1", [promoterId]);
        assert.equal(touches.rowCount, 1);
        assert.equal(touches.rows[0].campaign_id, campaign.id, "the click is credited to the live campaign");

        const bot = await click(["priya_k", "launch"], "WhatsApp/2.23.20.0");
        assert.equal(bot.status, 302);
        assert.equal(bot.headers.getSetCookie().length, 0);
        const repeat = await click(["priya_k"], BROWSER_UA, visitorCookie);
        assert.equal(new URL(repeat.headers.get("location")!, "http://nlz.test").pathname, `/events/${evA.slug}`, "/r/<handle> resolves the creator's live campaign");
        assert.equal((await pool.query("SELECT COUNT(*)::int AS n FROM referral_touchpoints WHERE promoter_id = $1", [promoterId])).rows[0].n, 1, "bots and repeat clicks within 30 min are not counted");
        for (const bad of [["nobody_here"], ["priya_k", "no-such-campaign"], ["a", "b", "c"]]) {
          const r = await handleCreatorRedirect(req(`/r/${bad.join("/")}`, undefined, { headers: { "user-agent": BROWSER_UA } }), bad);
          assert.equal(new URL(r.headers.get("location")!, "http://nlz.test").pathname, "/events", bad.join("/"));
        }
      });

      const visitorToken = () => decodeURIComponent(visitorCookie.split("=")[1]!);
      const book = async (opts: { offerCode?: string | null; referralCode?: string | null; phone?: string; name?: string; qty?: number; visitor?: string | null; slug?: string; tierId?: string }) =>
        createDemoBooking(
          {
            eventSlug: opts.slug ?? evA.slug,
            attendeeName: opts.name ?? "Ravi Kumar",
            attendeeEmail: "",
            attendeePhone: opts.phone ?? mob(42),
            offerCode: opts.offerCode ?? null,
            referralCode: opts.referralCode ?? null,
            paymentChannel: "ORGANISER_UPI",
            items: [{ tierId: opts.tierId ?? evA.tierId, quantity: opts.qty ?? 2 }]
          } as never,
          { visitorToken: opts.visitor === undefined ? visitorToken() : opts.visitor, clientIp: "10.0.0.7", userId: null }
        );
      const verify = async (b: { id: string; referenceCode: string; totalInr: number }, utr = `UTR${crypto.randomBytes(5).toString("hex").toUpperCase()}`) => {
        await submitAttendeeUpiClaim(b.id, { claimedPaid: true, transactionRef: utr, claimToken: createUpiClaimToken(b.id, b.referenceCode) }, null);
        await verifyOrganiserUpiPayment(b.id, { decision: "APPROVE", expectedAmountInr: b.totalInr }, { id: ownerA.userId, email: null, role: "organiser_owner" });
        return utr;
      };
      const comm = async (bookingId: string) => (await pool.query("SELECT * FROM promoter_commissions WHERE booking_id = $1", [bookingId])).rows[0];
      const meKpis = async () => (await portal(creator.token)).body.creators[0];

      let sale1: Awaited<ReturnType<typeof book>>;
      await t.test("code + link: the code wins, the discount is server-side and capped; pending before verify", async () => {
        sale1 = await book({ offerCode: code.toLowerCase(), referralCode: code });
        assert.equal(sale1.subtotalInr, 1000);
        assert.equal(sale1.discountInr, 100, "campaign discount applied server-side");
        const attr = (await pool.query("SELECT * FROM referral_attributions WHERE booking_id = $1", [sale1.id])).rows[0];
        assert.equal(attr.promoter_id, promoterId);
        assert.equal(attr.attribution_source, "COUPON", "the code wins over the link; source recorded");
        assert.equal(attr.campaign_id, campaign.id);
        assert.equal(await comm(sale1.id), undefined, "no commission before organiser verification");
        const me = await meKpis();
        assert.equal(me.kpis.pendingSales, 1);
        assert.equal(me.kpis.commission.pendingEstimateInr, 90, "10% of ₹900 net, estimated");
        assert.equal(me.recentSales[0].state, "pending");
        assert.equal(me.recentSales[0].buyer, `Ravi ••${mob(42).slice(-2)}`, "buyer masked to first name + last 2 digits");
      });

      await t.test("a code alone attributes (no link, no cookie); an over-large flat discount is capped at the ticket price", async () => {
        const cheap = await upsertCampaign(
          {
            organizationId: ORG_A,
            name: "Cap test",
            eventIds: [evA.id],
            startsAt: new Date(now - 3600e3).toISOString(),
            endsAt: new Date(now + 5 * 86400e3).toISOString(),
            slug: "cap",
            commissionMode: "FLAT",
            commissionValue: 25,
            discountMode: "FLAT",
            discountValue: 5000
          },
          SEED_ACTOR
        );
        const inv = await post(ownerA.token, { organizationId: ORG_A, action: "INVITE", campaignId: cheap.id, name: "Cap Creator", phone: mob(60), handle: "cap_creator" });
        assert.equal(inv.status, 201);
        const b = await book({ offerCode: inv.body.referralCode, visitor: null, qty: 1, phone: mob(61) });
        assert.equal(b.discountInr, 500, "₹5000 off is capped at the ₹500 ticket");
        const attr = (await pool.query("SELECT * FROM referral_attributions WHERE booking_id = $1", [b.id])).rows[0];
        assert.equal(attr.promoter_id, inv.body.promoterId);
        assert.equal(attr.attribution_source, "COUPON");
      });

      await t.test("organiser verify -> earned (held until 48h after the event); re-verify is idempotent", async () => {
        await verify(sale1);
        const c = await comm(sale1.id);
        assert.ok(c, "commission created on organiser verification");
        assert.equal(Number(c.total_commission_inr), 90, "10% of the ₹900 net paid");
        assert.equal(c.status, "ON_HOLD");
        assert.equal(new Date(c.hold_anchor_at).toISOString(), "2027-11-27T21:00:00.000Z", "anchored at the event end");
        assert.equal(new Date(c.eligible_at).toISOString(), "2027-11-29T21:00:00.000Z", "payable 48h after the event");
        assert.equal(c.rule_snapshot_json.source, "CAMPAIGN");
        assert.equal((await meKpis()).recentSales[0].state, "earned");
        assert.equal((await meKpis()).kpis.commission.earned, 90);

        await assert.rejects(() => verify(sale1));
        const client = await pool.connect();
        try {
          const again = await evaluateCommissionForBookingTx(
            { ...sale1, status: "CONFIRMED", paymentStatus: "CONFIRMED", paymentChannel: "ORGANISER_UPI" },
            client
          );
          assert.equal(again?.id, c.id, "re-evaluation returns the existing commission");
        } finally {
          client.release();
        }
        assert.equal((await pool.query("SELECT COUNT(*)::int AS n FROM promoter_commissions WHERE booking_id = $1", [sale1.id])).rows[0].n, 1);
        const ledger = await pool.query("SELECT COUNT(*)::int AS n FROM ledger_entries WHERE booking_id = $1 AND entry_type = 'PROMOTER_COMMISSION'", [sale1.id]);
        assert.equal(ledger.rows[0].n, 1, "never double-counted in the ledger");
      });

      await t.test("refund -> reversed", async () => {
        const refund = await createRefundRequest({ bookingId: sale1.id, reason: "Cannot attend the event" }, null, { allowSupportOverride: true });
        const actor = { id: ownerA.userId, email: null, role: "organiser_owner" };
        await decideRefundRequest(refund.id, { status: "APPROVED" }, actor);
        await decideRefundRequest(refund.id, { status: "PROCESSED" }, actor);
        const c = await comm(sale1.id);
        assert.equal(Number(c.reversed_commission_inr), 90, "fully reversed");
        const me = await meKpis();
        assert.equal(me.recentSales.find((s: Json) => s.ref === sale1.referenceCode).state, "reversed");
        assert.equal(me.kpis.commission.reversed, 90);
        assert.equal(me.kpis.commission.earned, 0);
      });

      let sale2: Awaited<ReturnType<typeof book>>;
      await t.test("a new sale (link only) -> held inside the refund window -> payable after it", async () => {
        sale2 = await book({ phone: mob(43), name: "Meera S" });
        const attr = (await pool.query("SELECT * FROM referral_attributions WHERE booking_id = $1", [sale2.id])).rows[0];
        assert.equal(attr.promoter_id, promoterId, "last click within 30 days attributes without a code");
        assert.equal(attr.attribution_source, "REFERRAL_LINK");
        await verify(sale2);
        assert.equal(Number((await comm(sale2.id)).total_commission_inr), 100);
        await pool.query(
          "UPDATE promoter_commissions SET hold_anchor_at = NOW() - INTERVAL '1 hour', eligible_at = NOW() + INTERVAL '47 hours' WHERE booking_id = $1",
          [sale2.id]
        );
        assert.equal((await meKpis()).recentSales.find((s: Json) => s.ref === sale2.referenceCode).state, "held");
        assert.equal((await comm(sale2.id)).status, "ON_HOLD", "not released inside the window");
        await pool.query("UPDATE promoter_commissions SET eligible_at = NOW() - INTERVAL '1 minute' WHERE booking_id = $1", [sale2.id]);
        const l = await list(ownerA.token);
        const row = l.body.creators.find((c: Json) => c.promoterId === promoterId);
        assert.equal((await comm(sale2.id)).status, "ELIGIBLE", "released on read once the window has passed");
        assert.equal(row.payableBalanceInr, 100);
        assert.equal(row.kpis.commission.payable, 100);
      });

      await t.test("payout: organiser records amount, UPI ID, UTR, date; creator sees paid; duplicates and overpay refused", async () => {
        const over = await post(ownerA.token, { organizationId: ORG_A, action: "RECORD_PAYOUT", promoterId, amountInr: 101, utr: "UTRR25OVER1", upiId: "priya@okaxis" });
        assert.equal(over.status, 400);
        const today = new Date().toISOString().slice(0, 10);
        const r = await post(ownerA.token, { organizationId: ORG_A, action: "RECORD_PAYOUT", promoterId, amountInr: 100, utr: "UTRR25PAY001", upiId: "priya@okaxis", paidOn: today });
        assert.equal(r.status, 201, JSON.stringify(r.body));
        assert.equal(r.body.paidThisFyInr, 100);
        assert.equal(r.body.tdsWarning, null);
        const dup = await post(ownerA.token, { organizationId: ORG_A, action: "RECORD_PAYOUT", promoterId, amountInr: 1, utr: "utrr25pay001" });
        assert.equal(dup.status, 400, "duplicate UTR refused");
        const me = await meKpis();
        assert.equal(me.recentSales.find((s: Json) => s.ref === sale2.referenceCode).state, "paid");
        assert.equal(me.kpis.commission.paid, 100);
        assert.deepEqual(me.payouts[0], { amountInr: 100, utr: "UTRR25PAY001", upiId: "priya@okaxis", paidOn: today });
        assert.equal(me.payableBalanceInr, 0);
      });

      await t.test("TDS u/s 194H warning past ₹20,000 paid in the financial year", async () => {
        await pool.query(
          `INSERT INTO promoter_payouts (id, promoter_id, organization_id, amount_inr, payment_ref, paid_by, paid_at, paid_on)
           VALUES ($1, $2, $3, 20000, 'UTRR25HIST1', 'seed', NOW(), CURRENT_DATE)`,
          [id("ppay"), promoterId, ORG_A]
        );
        const row = (await list(ownerA.token)).body.creators.find((c: Json) => c.promoterId === promoterId);
        assert.equal(row.paidThisFyInr, 20100);
        assert.equal(row.tdsWarning, "TDS u/s 194H may apply; check with your CA.");
      });

      await t.test("fraud flags: self-referral, buyer across many codes, duplicate UTR, click spike; flagged stays out of payable until cleared", async () => {
        // Self-referral: the creator buys with their own code.
        const self = await book({ offerCode: code, phone: creator.phone, name: "Priya Kapoor", visitor: null, qty: 1 });
        await verify(self);
        const selfComm = await comm(self.id);
        assert.equal(selfComm.status, "HELD_REVIEW");
        const flags = (await list(ownerA.token)).body.flags as Json[];
        const selfFlag = flags.find((f) => f.bookingRef === self.referenceCode && f.kind === "SELF_REFERRAL");
        assert.ok(selfFlag && selfFlag.status === "OPEN");
        assert.equal((await meKpis()).kpis.commission.review, Number(selfComm.total_commission_inr));
        await pool.query("UPDATE promoter_commissions SET eligible_at = NOW() - INTERVAL '1 minute', hold_anchor_at = NOW() - INTERVAL '2 days' WHERE id = $1", [selfComm.id]);
        await list(ownerA.token);
        assert.equal((await comm(self.id)).status, "HELD_REVIEW", "a flagged commission is never released to payable");

        // Clearing: event managers cannot; another organisation cannot; the owner can.
        assert.equal((await post(evMgrA.token, { organizationId: ORG_A, action: "CLEAR_FLAG", flagId: selfFlag!.id })).status, 403);
        assert.equal((await post(ownerB.token, { organizationId: ORG_A, action: "CLEAR_FLAG", flagId: selfFlag!.id })).status, 403);
        assert.equal((await post(ownerB.token, { organizationId: ORG_B, action: "CLEAR_FLAG", flagId: selfFlag!.id })).status, 404, "org B cannot clear org A's flag");
        const cleared = await post(ownerA.token, { organizationId: ORG_A, action: "CLEAR_FLAG", flagId: selfFlag!.id, note: "Known friend, approved" });
        assert.equal(cleared.status, 200);
        assert.equal(cleared.body.commissionStatus, "ELIGIBLE", "cleared after the window: payable");

        // The same buyer across 3 creators' codes within 30 days.
        const extra: string[] = [];
        for (const [i, handle] of [[70, "second_c"], [71, "third_c"]] as const) {
          const inv = await post(ownerA.token, { organizationId: ORG_A, action: "INVITE", campaignId: campaign.id, name: `C ${handle}`, phone: mob(i), handle });
          extra.push(inv.body.referralCode);
        }
        const hopper = mob(80);
        const h1 = await book({ offerCode: code, phone: hopper, visitor: null, qty: 1 });
        const h2 = await book({ offerCode: extra[0], phone: hopper, visitor: null, qty: 1 });
        const h3 = await book({ offerCode: extra[1], phone: hopper, visitor: null, qty: 1 });
        const reasons = async (b: { id: string }) =>
          (await pool.query("SELECT fraud_reasons_json FROM referral_attributions WHERE booking_id = $1", [b.id])).rows[0].fraud_reasons_json as string[];
        assert.equal((await reasons(h1)).includes("BUYER_MANY_CODES"), false);
        assert.equal((await reasons(h2)).includes("BUYER_MANY_CODES"), false);
        assert.ok((await reasons(h3)).includes("BUYER_MANY_CODES"), "third distinct creator for one buyer is flagged");
        await verify(h3);
        assert.equal((await comm(h3.id)).status, "HELD_REVIEW");

        // Duplicate UTR: a UTR already used on another organisation's booking (inside one organisation
        // the unique index uniq_bookings_org_submitted_utr already refuses it).
        const otherOrg = await book({ slug: evB.slug, tierId: evB.tierId, phone: mob(82), visitor: null, qty: 1 });
        await pool.query("UPDATE bookings SET payment_submitted_ref = 'UTRR25PAY001X' WHERE id = $1", [otherOrg.id]);
        const d1 = await book({ phone: mob(81), visitor: null, offerCode: code, qty: 1 });
        await pool.query("UPDATE bookings SET status = 'CONFIRMED', payment_status = 'CONFIRMED', payment_submitted_ref = $2 WHERE id = $1", [d1.id, "UTRR25PAY001X"]);
        const client = await pool.connect();
        try {
          await client.query("BEGIN");
          const c = await evaluateCommissionForBookingTx(
            { ...d1, status: "CONFIRMED", paymentStatus: "CONFIRMED", paymentChannel: "ORGANISER_UPI", paymentSubmittedRef: "UTRR25PAY001X" },
            client
          );
          await client.query("COMMIT");
          assert.equal(c?.status, "HELD_REVIEW");
        } finally {
          client.release();
        }
        const dupFlag = (await pool.query("SELECT * FROM creator_fraud_flags WHERE booking_id = $1 AND kind = 'DUPLICATE_UTR'", [d1.id])).rows[0];
        assert.ok(dupFlag, "duplicate UTR flagged");

        // Click spike: 50 clicks in 24h, no checkout started.
        await pool.query(
          `INSERT INTO referral_touchpoints (id, organization_id, promoter_id, visitor_token_hash, touch_type)
           SELECT 'tch_spike_' || g || '_${RUN}', $1, $2, md5('spike' || g), 'CLICK' FROM generate_series(1, 50) g`,
          [ORG_A, extra.length ? (await pool.query("SELECT id FROM promoters WHERE referral_code = $1", [extra[0]])).rows[0].id : promoterId]
        );
        const after = (await list(ownerA.token)).body.flags as Json[];
        assert.ok(after.some((f) => f.kind === "CLICK_SPIKE_NO_CHECKOUT" && f.creatorHandle === "second_c"), "click spike flagged");
        assert.equal(after.some((f) => f.kind === "CLICK_SPIKE_NO_CHECKOUT" && f.creatorHandle === "priya_k"), false);
      });

      await t.test("tenant isolation: cross-organisation and cross-role 403s; creators see only their own data", async () => {
        assert.equal((await list(ownerB.token, ORG_A)).status, 403, "org B owner cannot list org A creators");
        assert.equal((await list(creator.token, ORG_A)).status, 403, "a creator cannot open the organiser list");
        for (const body of [
          { action: "INVITE", campaignId: campaign.id, name: "X", phone: mob(95), handle: "intruder" },
          { action: "SET_TERMS", campaignId: campaign.id, promoterId, commissionMode: "PERCENTAGE", commissionValue: 99 },
          { action: "SET_STATUS", promoterId, status: "SUSPENDED" },
          { action: "RECORD_PAYOUT", promoterId, amountInr: 1, utr: "UTRR25XTEN1" },
          { action: "SYNC_OFFERS", campaignId: campaign.id }
        ]) {
          assert.equal((await post(ownerB.token, { organizationId: ORG_A, ...body })).status, 403, `org B: ${body.action}`);
          assert.equal((await post(creator.token, { organizationId: ORG_A, ...body })).status, 403, `creator: ${body.action}`);
        }
        // Org B acting in its own org on org A's ids gets nothing.
        assert.equal((await post(ownerB.token, { organizationId: ORG_B, action: "SET_TERMS", campaignId: campaign.id, promoterId })).status, 403);
        assert.equal((await post(ownerB.token, { organizationId: ORG_B, action: "SET_STATUS", promoterId, status: "SUSPENDED" })).status, 404);
        const csvB = await handleOrganiserCreatorsGet(req(`/api/organiser/creator-program?organizationId=${ORG_A}&format=csv`, ownerB.token));
        assert.equal(csvB.status, 403);
        assert.equal((await handleOrganiserCreatorsGet(req(`/api/organiser/creator-program?organizationId=${ORG_A}&format=csv`, evMgrA.token))).status, 403, "event managers cannot export");

        // Org B creator: separate data.
        const campB = await upsertCampaign(
          { organizationId: ORG_B, name: "B camp", eventIds: [evB.id], startsAt: new Date(now - 3600e3).toISOString(), endsAt: new Date(now + 86400e3).toISOString(), slug: "launch", commissionMode: "FLAT", commissionValue: 50 },
          SEED_ACTOR
        );
        assert.equal((await post(ownerB.token, { organizationId: ORG_B, action: "INVITE", campaignId: campB.id, name: "Bee", phone: creatorB.phone, handle: "bee_b" })).status, 201);
        const pb = await portal(creatorB.token);
        assert.equal(pb.body.creators.length, 1);
        assert.equal(pb.body.creators[0].handle, "bee_b");
        assert.equal(JSON.stringify(pb.body).includes("priya_k"), false, "no other creator's data");
        const pa = await portal(creator.token);
        assert.equal(pa.body.creators.length, 1);
        assert.equal(JSON.stringify(pa.body).includes(mob(42)), false, "buyer phones never reach the creator");
        assert.equal(JSON.stringify(pa.body).includes("Kumar"), false, "buyer surnames never reach the creator");
        const noCreator = await mkUser("nobody", mob(99), []);
        assert.equal((await portal(noCreator.token)).status, 403);
        assert.equal((await portal("")).status, 401);
      });

      await t.test("CSV: audited, creator-level only, no buyer PII", async () => {
        const res = await handleOrganiserCreatorsGet(req(`/api/organiser/creator-program?organizationId=${ORG_A}&format=csv`, ownerA.token));
        assert.equal(res.status, 200);
        assert.match(res.headers.get("content-type")!, /text\/csv/);
        const csv = await res.text();
        const lines = csv.trim().split("\n");
        assert.ok(lines[0]!.replaceAll('"', "").startsWith("rank,creator,handle,code,status,clicks"), lines[0]);
        assert.equal(lines.length, 1 + 4, "header + 4 org A creators");
        for (const needle of ["Ravi", "Meera", mob(42).slice(3), mob(43).slice(3), creator.phone.slice(3), "@", "UTR"]) {
          assert.equal(csv.includes(needle), false, `CSV must not contain ${needle}`);
        }
        const audit = await pool.query("SELECT after_json FROM audit_logs WHERE action = 'CREATORS_CSV_EXPORTED' AND target_id = $1", [ORG_A]);
        assert.equal(audit.rowCount, 1);
        assert.equal(audit.rows[0].after_json.rows, 4);
      });

      await t.test("super admin: read-only cross-organisation table and flags; operations staff refused", async () => {
        const res = await handleAdminCreatorsGet(req("/api/admin/creators", superAdmin.token));
        assert.equal(res.status, 200);
        const body = (await res.json()) as Json;
        const orgs = new Set(body.creators.map((c: Json) => c.organizationId));
        assert.ok(orgs.has(ORG_A) && orgs.has(ORG_B));
        assert.ok(body.flags.length >= 3);
        assert.equal(JSON.stringify(body).includes(creator.phone), false, "no phone numbers in the admin view");
        assert.equal((await handleAdminCreatorsGet(req("/api/admin/creators", ops.token))).status, 403);
        assert.equal((await handleAdminCreatorsGet(req("/api/admin/creators", ownerA.token))).status, 403);
      });

      await t.test("payouts in parts: a partial payout's leftover counts, so paying the balance marks every sale paid", async () => {
        const inv = await post(ownerA.token, { organizationId: ORG_A, action: "INVITE", campaignId: campaign.id, name: "Split Pay", phone: mob(70), handle: "split_pay" });
        assert.equal(inv.status, 201, JSON.stringify(inv.body));
        const pid = inv.body.promoterId as string;
        const sales = [await book({ phone: mob(71), visitor: null, qty: 1 }), await book({ phone: mob(72), visitor: null, qty: 1 })];
        for (const [i, b] of sales.entries()) {
          await pool.query(
            `INSERT INTO promoter_commissions (id, booking_id, organization_id, promoter_id, gross_booking_inr, discount_inr, net_eligible_inr,
                                               rule_snapshot_json, base_commission_inr, total_commission_inr, status, eligible_at, created_at)
             VALUES ($1,$2,$3,$4,1000,0,1000,'{}'::jsonb,200,200,'ELIGIBLE',NOW() - INTERVAL '1 hour', NOW() - ($5 || ' minutes')::interval)`,
            [id("pc"), b.id, ORG_A, pid, String(10 - i)]
          );
        }
        const pay = (amountInr: number, utr: string) =>
          post(ownerA.token, { organizationId: ORG_A, action: "RECORD_PAYOUT", promoterId: pid, amountInr, utr });
        assert.equal((await pay(150, "UTRSPLIT01")).status, 201, "a partial payout is accepted");
        let rows = await pool.query("SELECT status FROM promoter_commissions WHERE promoter_id = $1 ORDER BY created_at", [pid]);
        assert.deepEqual(rows.rows.map((r) => r.status), ["ELIGIBLE", "ELIGIBLE"], "₹150 covers no ₹200 sale yet");
        const r2 = await pay(250, "UTRSPLIT02");
        assert.equal(r2.status, 201, JSON.stringify(r2.body));
        rows = await pool.query("SELECT status FROM promoter_commissions WHERE promoter_id = $1 ORDER BY created_at", [pid]);
        assert.deepEqual(rows.rows.map((r) => r.status), ["PAID", "PAID"], "₹150 + ₹250 settles both ₹200 sales");
        const row = (await list(ownerA.token)).body.creators.find((c: Json) => c.promoterId === pid);
        assert.equal(row.payableBalanceInr, 0);
        assert.equal((await pay(1, "UTRSPLIT03")).status, 400, "nothing left to pay");
      });

      await t.test("per-creator override beats the campaign rate", async () => {
        const r = await post(ownerA.token, { organizationId: ORG_A, action: "SET_TERMS", campaignId: campaign.id, promoterId, commissionMode: "FLAT", commissionValue: 75 });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        const b = await book({ phone: mob(44), offerCode: code, visitor: null, qty: 1 });
        await verify(b);
        const c = await comm(b.id);
        assert.equal(Number(c.total_commission_inr), 75);
        assert.equal(c.rule_snapshot_json.source, "CREATOR_OVERRIDE");
      });

      await t.test("suspension: link stops resolving, code deactivated, portal 403; reactivation restores", async () => {
        const s = await post(ownerA.token, { organizationId: ORG_A, action: "SET_STATUS", promoterId, status: "SUSPENDED" });
        assert.equal(s.status, 200);
        assert.equal(new URL((await click(["priya_k", "launch"])).headers.get("location")!, "http://nlz.test").pathname, "/events");
        const offer = (await pool.query("SELECT is_active FROM offers WHERE event_id = $1 AND code = $2", [evA.id, code])).rows[0];
        assert.equal(offer.is_active, false);
        const p = await portal(creator.token);
        assert.equal(p.status, 403);
        assert.equal(p.body.creatorStatus, "suspended");
        assert.equal((await post(ownerA.token, { organizationId: ORG_A, action: "SET_STATUS", promoterId, status: "ACTIVE" })).status, 200);
        assert.equal((await portal(creator.token)).status, 200);
        assert.equal((await pool.query("SELECT is_active FROM offers WHERE event_id = $1 AND code = $2", [evA.id, code])).rows[0].is_active, true);
      });

      await t.test("an invited creator who also applies is approved into the same record and keeps their code", async () => {
        const before = await pool.query("SELECT COUNT(*)::int AS n FROM promoters WHERE organization_id = $1 AND phone = $2", [ORG_A, creator.phone]);
        assert.equal(before.rows[0].n, 1);
        const app = await submitCreatorApplication(
          { displayName: "Priya Kapoor", primaryPlatform: "INSTAGRAM", instagramUrl: "https://instagram.com/priya_k", termsAccepted: true },
          { userId: creator.userId, phone: creator.phone }
        );
        const res = await reviewCreatorApplication(
          { applicationId: app.id, organizationId: ORG_A, decision: "APPROVED" },
          { id: ownerA.userId, email: null, role: "organiser_owner" }
        );
        assert.equal(res.promoterId, promoterId, "approval reuses the invited creator record");
        const after = await pool.query("SELECT referral_code FROM promoters WHERE organization_id = $1 AND phone = $2", [ORG_A, creator.phone]);
        assert.equal(after.rowCount, 1, "still exactly one creator record for this person in this organisation");
        assert.equal(after.rows[0].referral_code, code, "the creator keeps the code they were already sharing");
        assert.equal((await portal(creator.token)).status, 200);
      });
    } finally {
      await resetPoolForTests();
      for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
      Object.assign(process.env, saved);
    }
  }
);
