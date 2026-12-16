/**
 * WhatsApp Catalog checkout on real PostgreSQL, end to end through the existing services:
 * catalog cart webhook -> age, gender, city -> direct organiser UPI booking -> UTR claim ->
 * organiser verification -> tickets -> PDF pass on WhatsApp (PR #39) -> single-use scan.
 *
 * Meta's Graph API is stubbed (no network, nobody is messaged). Runs only with
 * TEST_DATABASE_URL pointing at an isolated local database.
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";
import { calculatePriceBreakdown } from "@nightlifez/shared";
import { verifyQrPayload } from "../src/lib/auth.ts";
import { ensureSchemaBootstrapped } from "../src/lib/bootstrapDb.ts";
import { processWhatsAppWebhookPayload, verifyMetaWebhookSignature } from "../src/lib/crmCommsService.ts";
import { getPool, resetPoolForTests } from "../src/lib/db.ts";
import { upsertOrganiserEvent, verifyAndCheckInTicket } from "../src/lib/operationsStore.ts";
import { upsertOrganiserPaymentProfile } from "../src/lib/organiserPaymentService.ts";
import { processDuePassDeliveries, setPassRendererForTests } from "../src/lib/passDeliveryService.ts";
import { loadBookingForPasses } from "../src/lib/passPdfService.ts";
import { decidePaymentClaim } from "../src/lib/paymentInboxService.ts";
import { upsertCatalogMapping } from "../src/lib/waCommerce/catalogMapping.ts";
import { getWhatsAppOperationalChecks } from "../src/lib/waCommerce/opsChecks.ts";
import {
  dispatchSessionMessage,
  ingestCommerceWebhook,
  processInboundForContacts,
  runCommerceSweep
} from "../src/lib/waCommerce/service.ts";

const TEST_DB_URL = process.env.TEST_DATABASE_URL?.trim();
if (TEST_DB_URL) {
  const host = new URL(TEST_DB_URL).hostname;
  if (!["127.0.0.1", "localhost", ""].includes(host)) {
    throw new Error(`Refusing to run PG integration test against non-local host: ${host}`);
  }
}

const ORG_ID = "org-nightlifez-originals";
const OWNER = { id: "usr-wa-pg-owner", email: "owner@wa-pg.test", role: "organiser_owner" };
const RUN = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const CATALOG = `cat-${RUN}`;
const APP_SECRET = "wa-pg-app-secret";
let seq = 0;

const ENV_KEYS = [
  "DATABASE_URL",
  "NIGHTLIFEZ_AUTH_SECRET",
  "PASS_PDF_ENABLED",
  "WHATSAPP_PASS_DELIVERY_ENABLED",
  "WHATSAPP_ENABLED",
  "WHATSAPP_PHONE_NUMBER_ID",
  "WHATSAPP_ACCESS_TOKEN",
  "WHATSAPP_APP_SECRET",
  "WHATSAPP_PASS_TEMPLATE_NAME",
  "WHATSAPP_PASS_TEMPLATE_LANGUAGE",
  "WHATSAPP_COMMERCE_AUTOMATION_ENABLED",
  "WHATSAPP_COMMERCE_TEST_ALLOWLIST",
  "WHATSAPP_COMMERCE_CATALOG_URL"
] as const;

interface Sent {
  to: string | null;
  recipient: string | null;
  type: string;
  text: string | null;
  template: string | null;
}

function installGraphStub() {
  const sent: Sent[] = [];
  let media = 0;
  let failTemplates = false;
  let failTexts: null | "error500" | "reject" = null;
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (!url.startsWith("https://graph.facebook.com/")) return realFetch(input, init);
    if (url.endsWith("/media")) {
      media += 1;
      return Response.json({ id: `media_${media}` });
    }
    const body = JSON.parse(String(init?.body));
    if (body.type === "template" && failTemplates) {
      // A definite rejection (4xx): retried safely. Ambiguous outcomes are covered in pass-fulfilment-pg.
      return Response.json({ error: { code: 131009, message: "(#131009) Parameter value is not valid" } }, { status: 400 });
    }
    if (body.type === "text" && failTexts === "error500") {
      return Response.json({ error: { code: 131000, message: "Something went wrong" } }, { status: 500 });
    }
    if (body.type === "text" && failTexts === "reject") {
      return Response.json({ error: { code: 131047, message: "Re-engagement message" } }, { status: 400 });
    }
    sent.push({
      to: body.to ?? null,
      recipient: body.recipient ?? null,
      type: body.type,
      text: body.text?.body ?? null,
      template: body.template?.name ?? null
    });
    return Response.json({ messages: [{ id: `wamid.OUT${RUN}${sent.length}` }] });
  }) as typeof fetch;
  return {
    sent,
    mediaCount: () => media,
    setFailTemplates: (v: boolean) => {
      failTemplates = v;
    },
    setFailTexts: (v: null | "error500" | "reject") => {
      failTexts = v;
    },
    restore: () => {
      globalThis.fetch = realFetch;
    }
  };
}

interface Contact {
  phone: string | null;
  userId: string;
  name: string;
  allowed: boolean;
}

const allowlist: string[] = [];
let phoneSeq = 0;
function contact(name: string, opts: { allowed?: boolean; usernameOnly?: boolean } = {}): Contact {
  const c: Contact = {
    phone: opts.usernameOnly ? null : `+9198${String(Math.floor(Math.random() * 1e4)).padStart(4, "0")}${String(++phoneSeq).padStart(4, "0")}`,
    userId: `IN.${RUN}${phoneSeq}${name}`,
    name,
    allowed: opts.allowed ?? true
  };
  if (c.allowed) {
    allowlist.push(c.userId);
    process.env.WHATSAPP_COMMERCE_TEST_ALLOWLIST = allowlist.join(",");
  }
  return c;
}

type Msg = Record<string, unknown>;
function payload(c: Contact, message: Msg, id = `wamid.IN${RUN}.${++seq}`) {
  return {
    object: "whatsapp_business_account",
    entry: [
      {
        id: "waba-test",
        changes: [
          {
            field: "messages",
            value: {
              messaging_product: "whatsapp",
              metadata: { phone_number_id: "100000000000001" },
              contacts: [{ profile: { name: c.name }, user_id: c.userId, ...(c.phone ? { wa_id: c.phone.slice(1) } : {}) }],
              messages: [
                {
                  id,
                  from_user_id: c.userId,
                  ...(c.phone ? { from: c.phone.slice(1) } : {}),
                  timestamp: String(Math.floor(Date.now() / 1000)),
                  ...message
                }
              ]
            }
          }
        ]
      }
    ]
  };
}
const text = (body: string): Msg => ({ type: "text", text: { body } });
const order = (items: Array<[string, number, number?, string?]>, catalog = CATALOG): Msg => ({
  type: "order",
  order: {
    catalog_id: catalog,
    text: "",
    product_items: items.map(([id, quantity, price, currency]) => ({
      product_retailer_id: id,
      quantity,
      item_price: price,
      currency: currency ?? "INR"
    }))
  }
});

test(
  "PostgreSQL WhatsApp Catalog checkout: cart -> details -> UPI claim -> verified -> one PDF pass -> single-use scan",
  { skip: !TEST_DB_URL ? "Set TEST_DATABASE_URL to an isolated test Postgres DB to run" : false },
  async (t) => {
    const prevEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
    process.env.DATABASE_URL = TEST_DB_URL;
    process.env.NIGHTLIFEZ_AUTH_SECRET = "pg-test-auth-secret-32-bytes-minimum";
    process.env.PASS_PDF_ENABLED = "true";
    process.env.WHATSAPP_PASS_DELIVERY_ENABLED = "true";
    process.env.WHATSAPP_ENABLED = "true";
    process.env.WHATSAPP_PHONE_NUMBER_ID = "100000000000001";
    process.env.WHATSAPP_ACCESS_TOKEN = "test-access-token";
    process.env.WHATSAPP_APP_SECRET = APP_SECRET;
    process.env.WHATSAPP_PASS_TEMPLATE_NAME = "pass_delivery_test";
    process.env.WHATSAPP_PASS_TEMPLATE_LANGUAGE = "en";
    process.env.WHATSAPP_COMMERCE_AUTOMATION_ENABLED = "true";
    process.env.WHATSAPP_COMMERCE_TEST_ALLOWLIST = "";
    delete process.env.WHATSAPP_COMMERCE_CATALOG_URL;
    const graph = installGraphStub();
    await resetPoolForTests();
    const pool = getPool();
    assert.ok(pool);

    /** Deliver one signed-webhook message and run the checkout; returns the texts sent back. */
    const say = async (c: Contact, message: Msg, id?: string) => {
      const before = graph.sent.length;
      const ingest = await ingestCommerceWebhook(payload(c, message, id));
      await processInboundForContacts(ingest.contactKeys);
      return {
        ingest,
        replies: graph.sent
          .slice(before)
          .filter((s) => s.type === "text")
          .map((s) => s.text ?? "")
      };
    };
    const checkoutOf = async (c: Contact) =>
      (await pool.query("SELECT * FROM whatsapp_checkouts WHERE contact_key = $1 ORDER BY created_at DESC LIMIT 1", [c.userId])).rows[0];
    const passRows = async (bookingId: string) =>
      (await pool.query("SELECT * FROM communication_outbox WHERE booking_id = $1 AND message_kind = 'PASS_DOCUMENT'", [bookingId])).rows;
    const approve = async (bookingId: string) => {
      const b = (await loadBookingForPasses(bookingId))!;
      return decidePaymentClaim(
        ORG_ID,
        "EVENT_TICKET",
        b.id,
        {
          decision: "APPROVE",
          bankCreditConfirmed: true,
          expectedAmountInr: b.totalInr,
          expectedReferenceCode: b.referenceCode,
          expectedUtr: b.paymentSubmittedRef ?? undefined
        },
        OWNER
      );
    };
    const utr = () => `4${Date.now().toString().slice(-8)}${String(++seq).padStart(3, "0")}`.slice(0, 12);

    try {
      await ensureSchemaBootstrapped(pool);
      await upsertOrganiserPaymentProfile(
        ORG_ID,
        { upiEnabled: true, upiId: "wa.pg@okaxis", payeeDisplayName: "WA PG Org", paymentInstructions: "Add the reference" },
        OWNER
      );
      const evt = await upsertOrganiserEvent(
        {
          organizationId: ORG_ID,
          venueSlug: "skyline-amphitheatre-bengaluru",
          title: `WA Checkout Night ${RUN}`,
          category: "music",
          citySlug: "bengaluru",
          dateLabel: "Sat, 27 Nov 2027 • 8:00 PM",
          startsAt: "2027-11-27T14:30:00.000Z",
          endsAt: "2027-11-27T21:00:00.000Z",
          lifecycleStatus: "PUBLISHED",
          ageLimit: "18+ yrs",
          summary: "WhatsApp checkout PG verification event.",
          tiers: [
            { sectionId: "sec-ga", name: "General", description: "Entry before 10 PM", priceInr: 499, totalQuota: 100, maxPerOrder: 4 },
            { sectionId: "sec-vip", name: "VIP Table", description: "Table for two, one bottle", priceInr: 1500, totalQuota: 4, maxPerOrder: 2 },
            { sectionId: "sec-ga", name: "Phase 2", description: "Later release", priceInr: 699, totalQuota: 50, maxPerOrder: 4, salesPhase: "UPCOMING" },
            { sectionId: "sec-ga", name: "Retired", description: "No longer sold", priceInr: 399, totalQuota: 50, maxPerOrder: 4 }
          ]
        } as Parameters<typeof upsertOrganiserEvent>[0],
        OWNER
      );
      const tierNamed = (name: string) => {
        const tier = evt.tiers.find((x) => x.name === name);
        assert.ok(tier, name);
        return tier;
      };
      const [ga, vip, later, retired] = ["General", "VIP Table", "Phase 2", "Retired"].map(tierNamed);
      await pool.query("UPDATE ticket_tiers SET is_active = FALSE WHERE id = $1", [retired!.id]);
      for (const [rid, tier] of [
        ["ga", ga],
        ["vip", vip],
        ["later", later],
        ["retired", retired]
      ] as const) {
        await upsertCatalogMapping(
          { organizationId: ORG_ID, catalogId: CATALOG, productRetailerId: rid, eventId: evt.id, tierId: tier!.id },
          OWNER.id
        );
      }

      await t.test("catalog mappings are validated against the organisation's own event and tier", async () => {
        await assert.rejects(
          upsertCatalogMapping({ organizationId: ORG_ID, catalogId: CATALOG, productRetailerId: "x", eventId: evt.id, tierId: "tier-nope" }, null),
          /tier not found/
        );
        await assert.rejects(
          upsertCatalogMapping({ organizationId: "org-someone-else", catalogId: CATALOG, productRetailerId: "ga", eventId: evt.id, tierId: ga!.id }, null),
          /Event not found/
        );
      });

      await t.test("webhook signature: only the exact raw body signed with the app secret is accepted", () => {
        const raw = JSON.stringify(payload(contact("Sig"), text("hi")));
        const sig = `sha256=${crypto.createHmac("sha256", APP_SECRET).update(raw, "utf8").digest("hex")}`;
        assert.equal(verifyMetaWebhookSignature(raw, sig), true);
        assert.equal(verifyMetaWebhookSignature(`${raw} `, sig), false, "a changed body fails");
        assert.equal(verifyMetaWebhookSignature(raw, `sha256=${"0".repeat(64)}`), false);
        assert.equal(verifyMetaWebhookSignature(raw, null), false);
        const wrong = `sha256=${crypto.createHmac("sha256", "other-secret").update(raw, "utf8").digest("hex")}`;
        assert.equal(verifyMetaWebhookSignature(raw, wrong), false);
      });

      await t.test("feature flag OFF: nothing is stored and nobody is messaged", async () => {
        process.env.WHATSAPP_COMMERCE_AUTOMATION_ENABLED = "false";
        try {
          const c = contact("FlagOff");
          const { ingest, replies } = await say(c, order([["ga", 1, 499]]));
          assert.deepEqual([ingest.accepted, ingest.contactKeys.length], [0, 0]);
          assert.equal(replies.length, 0);
          assert.equal(await checkoutOf(c), undefined);
        } finally {
          process.env.WHATSAPP_COMMERCE_AUTOMATION_ENABLED = "true";
        }
      });

      await t.test("customers off the test allowlist are never stored or messaged", async () => {
        const stranger = contact("Stranger", { allowed: false });
        const before = graph.sent.length;
        const { ingest } = await say(stranger, order([["ga", 1, 499]]));
        assert.equal(ingest.skipped, 1);
        assert.equal(graph.sent.length, before);
        const stored = await pool.query("SELECT 1 FROM whatsapp_inbound_messages WHERE contact_key = $1", [stranger.userId]);
        assert.equal(stored.rowCount, 0);
        assert.equal(await checkoutOf(stranger), undefined);

        // Even a reply queued directly for them is refused at send time.
        await pool.query(
          `INSERT INTO communication_outbox (id, organization_id, recipient_phone, recipient_user_id, recipient_name, purpose, rendered_body,
             variables_json, idempotency_key, status, provider, message_kind)
           VALUES ($1,$2,$3,$4,'x','TRANSACTIONAL','hello','{}'::jsonb,$5,'QUEUED','whatsapp','SESSION_TEXT')`,
          [`out_s${RUN}`, ORG_ID, stranger.phone, stranger.userId, `test-stranger-${RUN}`]
        );
        const r = await dispatchSessionMessage(`out_s${RUN}`);
        assert.equal(r.status, "SUPPRESSED");
        assert.match(String(r.reason), /ALLOWLIST/);
        assert.equal(graph.sent.length, before);
      });

      await t.test("unknown product_retailer_id: safe failure naming the exact missing mapping", async () => {
        const c = contact("Unknown");
        const { replies } = await say(c, order([["ga", 1, 499], [`nope-${RUN}`, 1, 999]]));
        const row = await checkoutOf(c);
        assert.equal(row.state, "CANCELLED");
        assert.match(row.close_reason, new RegExp(`MAPPING_MISSING: .*catalog ${CATALOG}, product_retailer_id nope-${RUN}`));
        assert.equal(row.booking_id, null, "no booking, no invented product");
        assert.equal(replies.length, 1);
        assert.match(replies[0]!, /isn't available/);
        const inbound = (await pool.query("SELECT needs_human FROM whatsapp_inbound_messages WHERE checkout_id = $1", [row.id])).rows[0];
        assert.equal(inbound.needs_human, true);
        const ops = await pool.query("SELECT 1 FROM ops_events WHERE metadata_json::text LIKE $1", [`%nope-${RUN}%`]).catch(() => null);
        if (ops) assert.ok((ops.rowCount ?? 0) >= 1, "ops event records the missing mapping");
      });

      await t.test("tiers not on sale or deactivated are refused", async () => {
        for (const rid of ["later", "retired"]) {
          const c = contact(`Tier${rid}`);
          await say(c, order([[rid, 1, rid === "later" ? 699 : 399]]));
          const row = await checkoutOf(c);
          assert.equal(row.state, "CANCELLED");
          assert.match(row.close_reason, /^TIER_UNAVAILABLE/);
        }
      });

      await t.test("the cart's item_price is never trusted: a mismatch is refused, not charged", async () => {
        const c = contact("Price");
        const { replies } = await say(c, order([["ga", 2, 1]]));
        const row = await checkoutOf(c);
        assert.equal(row.state, "CANCELLED");
        assert.match(row.close_reason, /^PRICE_MISMATCH: Catalog price 1 for ga does not match .* price 499/);
        assert.match(replies[0]!, /price .* has changed/);
      });

      await t.test("quantity limits, non-INR carts and over-capacity carts are refused", async () => {
        const q = contact("Qty");
        await say(q, order([["vip", 3, 1500]]));
        assert.match((await checkoutOf(q)).close_reason, /^QUANTITY/);
        const cur = contact("Cur");
        await say(cur, order([["ga", 1, 6, "USD"]]));
        assert.match((await checkoutOf(cur)).close_reason, /^CURRENCY/);
      });

      // ---- The main journey: multiple products and quantities ----
      const asha = contact("Asha");
      let bookingId = "";
      await t.test("valid order webhook: multiple products and quantities, priced by the server", async () => {
        const { ingest, replies } = await say(asha, order([["ga", 2, 499], ["vip", 1, 1500], ["ga", 1, 499]]));
        assert.equal(ingest.accepted, 1);
        const row = await checkoutOf(asha);
        assert.equal(row.state, "COLLECTING_AGE");
        assert.equal(row.event_id, evt.id);
        const lines = row.items_json as Array<{ tierId: string; quantity: number; unitPriceInr: number }>;
        assert.deepEqual(
          lines.map((l) => [l.tierId, l.quantity, l.unitPriceInr]),
          [
            [ga!.id, 3, 499],
            [vip!.id, 1, 1500]
          ],
          "same tier merged; unit prices from the tier"
        );
        const expected = calculatePriceBreakdown({
          tiers: evt.tiers,
          selections: [
            { tierId: ga!.id, quantity: 3 },
            { tierId: vip!.id, quantity: 1 }
          ],
          offers: []
        });
        assert.equal(row.total_inr, expected.totalInr);
        assert.equal(replies.length, 1);
        assert.match(replies[0]!, /3 × General/);
        assert.match(replies[0]!, /1 × VIP Table/);
        assert.match(replies[0]!, new RegExp(`₹${expected.totalInr.toLocaleString("en-IN")}`));
        assert.match(replies[0]!, /age/);
        assert.doesNotMatch(replies[0]!, /your name/i, "never asks for the name");
      });

      await t.test("duplicate WhatsApp message IDs are processed once", async () => {
        const id = `wamid.DUP${RUN}`;
        const first = await say(asha, text("hello?"), id);
        const second = await say(asha, text("hello?"), id);
        assert.equal(first.ingest.accepted, 1);
        assert.equal(second.ingest.accepted, 0);
        assert.equal(second.ingest.duplicates, 1);
        assert.equal(second.replies.length, 0, "no second reply");
        const replay = await ingestCommerceWebhook(payload(asha, order([["ga", 1, 499]]), `wamid.DUP${RUN}`));
        assert.equal(replay.duplicates, 1, "same ID can't become a new cart");
        const open = await pool.query("SELECT count(*)::int AS n FROM whatsapp_checkouts WHERE contact_key = $1", [asha.userId]);
        assert.equal(open.rows[0].n, 1);
      });

      await t.test("collects missing age, gender and city one at a time", async () => {
        const a = await say(asha, text("24"));
        assert.equal((await checkoutOf(asha)).state, "COLLECTING_GENDER");
        assert.match(a.replies.join("\n"), /gender/i);
        const row = await checkoutOf(asha);
        assert.equal(row.age, 24);
        assert.ok(row.consent_at, "consent recorded with the age reply");
        assert.equal(row.consent_notice_version, "WA-CHECKOUT-2026-12-v1");
      });

      await t.test("a question mid-checkout is answered from event data and never resets or re-asks", async () => {
        const q = await say(asha, text("is there VIP?"));
        const reply = q.replies.join("\n");
        assert.match(reply, /VIP Table is available at ₹1,500/);
        assert.match(reply, /gender/i, "continues where it was");
        assert.doesNotMatch(reply, /your \*age\*/i, "age not asked again");
        const row = await checkoutOf(asha);
        assert.equal(row.state, "COLLECTING_GENDER");
        assert.equal(row.age, 24);

        await say(asha, text("1"));
        const venue = await say(asha, text("where is the venue?"));
        assert.match(venue.replies.join("\n"), /Venue: /);
        assert.match(venue.replies.join("\n"), /city/i);
        const mid = await checkoutOf(asha);
        assert.equal(mid.state, "COLLECTING_CITY");
        assert.equal(mid.city, null, "the question was not taken as a city");
        assert.equal(mid.gender, "WOMAN");

        const unknown = await say(asha, text("can I bring my dog?"));
        assert.match(unknown.replies.join("\n"), /team member/);
        assert.equal((await checkoutOf(asha)).state, "COLLECTING_CITY");
        const flagged = await pool.query("SELECT needs_human FROM whatsapp_inbound_messages WHERE contact_key = $1 ORDER BY wa_timestamp DESC, received_at DESC LIMIT 1", [asha.userId]);
        assert.equal(flagged.rows[0].needs_human, true);
      });

      await t.test("with all details the existing direct-UPI booking is created and manual UPI steps are sent", async () => {
        const { replies } = await say(asha, text("Bengaluru"));
        const row = await checkoutOf(asha);
        assert.equal(row.state, "AWAITING_PAYMENT");
        assert.equal(row.city, "Bengaluru");
        bookingId = row.booking_id;
        const b = (await loadBookingForPasses(bookingId))!;
        assert.equal(b.status, "AWAITING_PAYMENT_VERIFICATION");
        assert.equal(b.totalInr, row.total_inr);
        assert.equal((b.tickets ?? []).length, 0);
        const msg = replies.join("\n");
        assert.match(msg, /wa\.pg@okaxis/);
        assert.match(msg, new RegExp(b.referenceCode));
        assert.match(msg, /UTR/);
        assert.doesNotMatch(msg, /upi:\/\//);
        assert.doesNotMatch(JSON.stringify(b), /"Bengaluru"/, "city is not copied onto the booking");
      });

      await t.test("payment claims without a UTR, and screenshots, issue nothing", async () => {
        const said = await say(asha, text("I have paid"));
        assert.match(said.replies.join("\n"), /UTR/);
        const shot = await say(asha, { type: "image", image: { id: "media-x", mime_type: "image/jpeg" } });
        assert.match(shot.replies.join("\n"), /screenshots/);
        const b = (await loadBookingForPasses(bookingId))!;
        assert.equal(b.paymentSubmittedAt ?? null, null);
        assert.equal((await passRows(bookingId)).length, 0);
      });

      await t.test("a UTR becomes a claim for the organiser; it never issues tickets or a pass", async () => {
        const u = utr();
        const { replies } = await say(asha, text(`UTR ${u}`));
        assert.match(replies.join("\n"), /organiser to verify/);
        const b = (await loadBookingForPasses(bookingId))!;
        assert.equal(b.status, "AWAITING_PAYMENT_VERIFICATION");
        assert.ok(b.paymentSubmittedAt);
        assert.equal((b.tickets ?? []).length, 0);
        assert.equal((await passRows(bookingId)).length, 0);
        assert.equal(graph.sent.filter((s) => s.type === "template").length, 0);
        assert.equal((await checkoutOf(asha)).state, "AWAITING_PAYMENT");

        const again = await say(asha, text(`UTR ${utr()}`));
        assert.match(again.replies.join("\n"), /already have your payment reference/);
        assert.equal((await say(asha, text("CANCEL"))).replies.join("\n").includes("can't be cancelled"), true);
        assert.equal((await loadBookingForPasses(bookingId))!.status, "AWAITING_PAYMENT_VERIFICATION");
      });

      await t.test("organiser verification issues tickets and one PDF pass exactly once, even when repeated", async () => {
        const results = await Promise.allSettled(Array.from({ length: 4 }, () => approve(bookingId)));
        const outcomes = results.map((r) => (r.status === "fulfilled" ? r.value.outcome : `ERR ${String(r.reason)}`));
        assert.equal(outcomes.filter((o) => o === "APPROVED").length, 1, outcomes.join(","));
        assert.equal(outcomes.filter((o) => o === "ALREADY_CONFIRMED").length, 3, outcomes.join(","));
        const b = (await loadBookingForPasses(bookingId))!;
        assert.equal(b.status, "CONFIRMED");
        assert.equal((b.tickets ?? []).length, 4, "3 General + 1 VIP");
        const rows = await passRows(bookingId);
        assert.equal(rows.length, 1);
        assert.equal(rows[0].status, "SENT");
        const docs = graph.sent.filter((s) => s.type === "template");
        assert.equal(docs.length, 1);
        assert.equal(docs[0]!.to, asha.phone!.slice(1));
        assert.equal((await checkoutOf(asha)).state, "PASS_SENT");

        // Replayed status webhooks and a second sweep send nothing more.
        const wamid = String(rows[0].provider_message_id);
        for (const s of ["delivered", "read", "delivered"]) {
          await processWhatsAppWebhookPayload({ entry: [{ changes: [{ value: { statuses: [{ id: wamid, status: s }] } }] }] });
        }
        await processDuePassDeliveries(ORG_ID);
        await approve(bookingId);
        assert.equal(graph.sent.filter((s) => s.type === "template").length, 1);
        assert.equal((await passRows(bookingId)).length, 1);
        assert.equal((await checkoutOf(asha)).state, "PASS_SENT");
      });

      await t.test("the pass QR is the signed NLZ1 token without personal data: first scan VALID, second ALREADY_USED", async () => {
        const b = (await loadBookingForPasses(bookingId))!;
        const token = b.tickets![0]!.qrToken!;
        assert.match(token, /^NLZ1\./);
        assert.equal(verifyQrPayload(token).validFormat, true);
        const ticket = b.tickets![0]!;
        const parts = token.split(".");
        assert.equal(parts.length, 5, "NLZ1.<ticket>.<event>.<code>.<sig> only");
        assert.deepEqual(parts.slice(1, 4), [ticket.id, evt.id, ticket.ticketCode], "nothing else (no age, gender or city) is in the QR");
        assert.doesNotMatch(token, /Bengaluru|WOMAN/i);
        const staff = { id: OWNER.id, email: OWNER.email };
        const first = await verifyAndCheckInTicket({ eventId: evt.id, ticketCodeOrToken: token, deviceId: "wa-pg" }, staff);
        assert.equal(first.result, "VALID");
        const second = await verifyAndCheckInTicket({ eventId: evt.id, ticketCodeOrToken: token, deviceId: "wa-pg" }, staff);
        assert.equal(second.result, "ALREADY_USED");
      });

      /** Runs a contact from cart to a submitted UTR and returns the booking ID. */
      const toClaim = async (c: Contact, items: Array<[string, number, number]> = [["ga", 1, 499]]) => {
        await say(c, order(items));
        await say(c, text("30"));
        await say(c, text("2"));
        await say(c, text("Mysuru"));
        const row = await checkoutOf(c);
        assert.equal(row.state, "AWAITING_PAYMENT", `${c.name}: ${row.state} ${row.close_reason ?? ""}`);
        await say(c, text(utr()));
        assert.ok((await checkoutOf(c)).payment_claimed_at);
        return String(row.booking_id);
      };
      const allowRetryNow = (id: string) => pool.query("UPDATE communication_outbox SET next_retry_at = NOW() - INTERVAL '1 second' WHERE id = $1", [id]);

      await t.test("a failed PDF render is retried safely and sends exactly one pass", async () => {
        const c = contact("Render");
        const id = await toClaim(c);
        setPassRendererForTests(async () => {
          throw new Error("renderer down");
        });
        try {
          assert.equal((await approve(id)).outcome, "APPROVED");
        } finally {
          setPassRendererForTests(null);
        }
        let [row] = await passRows(id);
        assert.equal(row.status, "FAILED");
        assert.equal((await checkoutOf(c)).state, "DELIVERY_FAILED");
        const before = graph.sent.filter((s) => s.type === "template").length;
        await allowRetryNow(row.id);
        await processDuePassDeliveries(ORG_ID);
        await processDuePassDeliveries(ORG_ID);
        [row] = await passRows(id);
        assert.equal(row.status, "SENT");
        assert.equal(graph.sent.filter((s) => s.type === "template").length, before + 1);
        assert.equal((await checkoutOf(c)).state, "PASS_SENT");
        assert.equal((await loadBookingForPasses(id))!.tickets!.length, 1, "tickets issued once");
      });

      await t.test("a failed WhatsApp send is retried safely and sends exactly one pass", async () => {
        const c = contact("Send");
        const id = await toClaim(c);
        graph.setFailTemplates(true);
        try {
          await approve(id);
        } finally {
          graph.setFailTemplates(false);
        }
        let [row] = await passRows(id);
        assert.equal(row.status, "FAILED");
        assert.match(String(row.failure_reason), /Meta HTTP 400/);
        assert.equal((await checkoutOf(c)).state, "DELIVERY_FAILED");
        const before = graph.sent.filter((s) => s.type === "template").length;
        await allowRetryNow(row.id);
        await Promise.all([processDuePassDeliveries(ORG_ID), processDuePassDeliveries(ORG_ID)]);
        [row] = await passRows(id);
        assert.equal(row.status, "SENT");
        assert.equal(graph.sent.filter((s) => s.type === "template").length, before + 1);
        assert.equal((await checkoutOf(c)).state, "PASS_SENT");
      });

      await t.test("STOP is respected: no replies, no pass message; START resumes", async () => {
        const c = contact("Stop");
        const id = await toClaim(c);
        const stop = await say(c, text("STOP"));
        assert.equal(stop.replies.length, 0);
        const quiet = await say(c, text("hello?"));
        assert.equal(quiet.replies.length, 0, "opted-out customers get no free-form replies");
        await approve(id);
        const [row] = await passRows(id);
        assert.equal(row.status, "SUPPRESSED");
        assert.equal((await loadBookingForPasses(id))!.status, "CONFIRMED", "payment still honoured");
        assert.equal((await checkoutOf(c)).state, "DELIVERY_FAILED");
        const start = await say(c, text("START"));
        assert.match(start.replies.join("\n"), /order updates here again/);
      });

      await t.test("username-only customers (BSUID, no phone) are messaged by recipient ID", async () => {
        const c = contact("Username", { usernameOnly: true });
        const before = graph.sent.length;
        await say(c, order([["ga", 1, 499]]));
        const out = graph.sent.slice(before);
        assert.equal(out.length, 1);
        assert.equal(out[0]!.to, null);
        assert.equal(out[0]!.recipient, c.userId);
      });

      await t.test("under-age customers are refused by the event's age limit", async () => {
        const c = contact("Young");
        await say(c, order([["ga", 1, 499]]));
        const r = await say(c, text("16"));
        assert.match(r.replies.join("\n"), /18\+ only/);
        const row = await checkoutOf(c);
        assert.equal(row.state, "CANCELLED");
        assert.match(row.close_reason, /^AGE_RESTRICTED/);
        assert.equal(row.booking_id, null);
      });

      await t.test("a second cart while one is open is offered, and NEW replaces it and releases stock", async () => {
        const c = contact("Swap");
        await say(c, order([["vip", 2, 1500]]));
        await say(c, text("29"));
        await say(c, text("2"));
        await say(c, text("Pune"));
        const first = await checkoutOf(c);
        assert.equal(first.state, "AWAITING_PAYMENT");
        const heldBefore = (await pool.query("SELECT remaining_quota FROM ticket_tiers WHERE id = $1", [vip!.id])).rows[0].remaining_quota;
        const offer = await say(c, order([["ga", 1, 499]]));
        assert.match(offer.replies.join("\n"), /Reply NEW/);
        assert.equal((await checkoutOf(c)).id, first.id, "the open order is untouched");
        await say(c, text("NEW"));
        const old = (await pool.query("SELECT state, close_reason FROM whatsapp_checkouts WHERE id = $1", [first.id])).rows[0];
        assert.deepEqual([old.state, old.close_reason], ["CANCELLED", "REPLACED_BY_NEW_CART"]);
        const fresh = await checkoutOf(c);
        assert.notEqual(fresh.id, first.id);
        assert.equal(fresh.state, "COLLECTING_AGE");
        const heldAfter = (await pool.query("SELECT remaining_quota FROM ticket_tiers WHERE id = $1", [vip!.id])).rows[0].remaining_quota;
        assert.equal(heldAfter, heldBefore + 2, "cancelled hold returned its stock");
        assert.equal((await loadBookingForPasses(first.booking_id))!.status, "CANCELLED");
      });

      await t.test("only one open checkout per customer, enforced by the database", async () => {
        const c = contact("Unique");
        await say(c, order([["ga", 1, 499]]));
        await assert.rejects(
          pool.query(
            "INSERT INTO whatsapp_checkouts (id, contact_key, cart_message_id, state) VALUES ($1,$2,$3,'COLLECTING_AGE')",
            [`wck_dup${RUN}`, c.userId, `wamid.manual${RUN}`]
          ),
          /uq_wa_checkout_open_per_contact/
        );
      });

      await t.test("free-form replies are only sent inside the 24-hour customer service window", async () => {
        const c = contact("Window");
        await say(c, text("hi"));
        await pool.query("UPDATE whatsapp_inbound_messages SET wa_timestamp = NOW() - INTERVAL '25 hours' WHERE contact_key = $1", [c.userId]);
        await pool.query(
          `INSERT INTO communication_outbox (id, organization_id, recipient_phone, recipient_user_id, recipient_name, purpose, rendered_body,
             variables_json, idempotency_key, status, provider, message_kind)
           VALUES ($1,$2,$3,$4,'x','TRANSACTIONAL','late reply','{}'::jsonb,$5,'QUEUED','whatsapp','SESSION_TEXT')`,
          [`out_w${RUN}`, ORG_ID, c.phone, c.userId, `test-window-${RUN}`]
        );
        const before = graph.sent.length;
        const r = await dispatchSessionMessage(`out_w${RUN}`);
        assert.equal(r.status, "SUPPRESSED");
        assert.match(String(r.reason), /24-hour/);
        assert.equal(graph.sent.length, before);
      });

      await t.test("the cron sweep picks up messages whose background processing did not run", async () => {
        const c = contact("Sweep");
        const ingest = await ingestCommerceWebhook(payload(c, order([["ga", 1, 499]])));
        assert.equal(ingest.accepted, 1);
        await pool.query("UPDATE whatsapp_inbound_messages SET received_at = NOW() - INTERVAL '2 minutes' WHERE contact_key = $1", [c.userId]);
        const before = graph.sent.length;
        const sweep = await runCommerceSweep();
        assert.ok(sweep.inboxContacts >= 1);
        assert.equal((await checkoutOf(c)).state, "COLLECTING_AGE");
        assert.equal(graph.sent.length, before + 1);
      });

      await t.test("a cart with any malformed line is refused whole, naming every bad line", async () => {
        const c = contact("Malformed");
        const before = (await pool.query("SELECT remaining_quota FROM ticket_tiers WHERE id = $1", [ga!.id])).rows[0].remaining_quota;
        const { replies } = await say(c, {
          type: "order",
          order: {
            catalog_id: CATALOG,
            product_items: [
              { product_retailer_id: "ga", quantity: 1, item_price: 499, currency: "INR" },
              { product_retailer_id: "", quantity: 1, item_price: 499, currency: "INR" },
              { product_retailer_id: "vip", quantity: 1, item_price: "", currency: "INR" },
              { product_retailer_id: "ga", quantity: "1.5", item_price: 499, currency: "INR" }
            ]
          }
        });
        const row = await checkoutOf(c);
        assert.equal(row.state, "CANCELLED");
        assert.match(row.close_reason, /^MALFORMED_CART: Cart refused, 3 problem\(s\)/);
        assert.match(row.close_reason, /line 2: MISSING_RETAILER_ID/);
        assert.match(row.close_reason, /line 3 \(vip\): MISSING_OR_INVALID_PRICE/);
        assert.match(row.close_reason, /line 4 \(ga\): INVALID_QUANTITY/);
        assert.equal(row.booking_id, null, "the valid line was not booked on its own");
        assert.equal((row.items_json as unknown[]).length, 4, "every submitted line is kept on record");
        assert.match(replies.join("\n"), /none of it was booked/);
        const after = (await pool.query("SELECT remaining_quota FROM ticket_tiers WHERE id = $1", [ga!.id])).rows[0].remaining_quota;
        assert.equal(after, before, "no stock held");
      });

      await t.test("a cart line without an explicit currency is refused (never assumed INR)", async () => {
        const c = contact("NoCurrency");
        await say(c, {
          type: "order",
          order: {
            catalog_id: CATALOG,
            product_items: [
              { product_retailer_id: "ga", quantity: 1, item_price: 499, currency: "INR" },
              { product_retailer_id: "ga", quantity: 1, item_price: 499 }
            ]
          }
        });
        const row = await checkoutOf(c);
        assert.equal(row.state, "CANCELLED");
        assert.match(row.close_reason, /^CURRENCY: .*line 2 \(ga\): CURRENCY_NOT_INR/);
        assert.equal(row.booking_id, null);
      });

      await t.test("an ambiguous reply send is UNCERTAIN and never resent; a rejected one is retried", async () => {
        const c = contact("ReplyAmbiguous");
        graph.setFailTexts("error500");
        try {
          await say(c, order([["ga", 1, 499]]));
        } finally {
          graph.setFailTexts(null);
        }
        const [row] = (await pool.query("SELECT * FROM communication_outbox WHERE recipient_user_id = $1 AND message_kind = 'SESSION_TEXT'", [c.userId])).rows;
        assert.equal(row.status, "UNCERTAIN");
        assert.ok(row.provider_attempted_at, "attempt recorded before calling Meta");
        await pool.query("UPDATE communication_outbox SET created_at = NOW() - INTERVAL '1 minute' WHERE id = $1", [row.id]);
        const before = graph.sent.length;
        await runCommerceSweep();
        assert.equal(graph.sent.length, before, "no automatic resend of a reply Meta may have delivered");
        assert.equal((await dispatchSessionMessage(String(row.id))).status, "SKIPPED");

        const r = contact("ReplyRejected");
        graph.setFailTexts("reject");
        try {
          await say(r, order([["ga", 1, 499]]));
        } finally {
          graph.setFailTexts(null);
        }
        const [rej] = (await pool.query("SELECT * FROM communication_outbox WHERE recipient_user_id = $1 AND message_kind = 'SESSION_TEXT'", [r.userId])).rows;
        assert.equal(rej.status, "FAILED");
        assert.match(String(rej.failure_reason), /Meta HTTP 400/);
        await pool.query("UPDATE communication_outbox SET created_at = NOW() - INTERVAL '1 minute' WHERE id = $1", [rej.id]);
        await runCommerceSweep();
        const [retried] = (await pool.query("SELECT status FROM communication_outbox WHERE id = $1", [rej.id])).rows;
        assert.equal(retried.status, "SENT");
      });

      await t.test("kill switch: turning automation off stops queued replies, new processing and sweep sends", async () => {
        const c = contact("KillSwitch");
        await say(c, text("hi"));
        // A reply that was queued but not yet sent when the switch went off.
        await pool.query(
          `INSERT INTO communication_outbox (id, organization_id, recipient_phone, recipient_user_id, recipient_name, purpose, rendered_body,
             variables_json, idempotency_key, status, provider, message_kind)
           VALUES ($1,$2,$3,$4,'x','TRANSACTIONAL','queued reply','{}'::jsonb,$5,'QUEUED','whatsapp','SESSION_TEXT'),
                  ($6,$2,$3,$4,'x','TRANSACTIONAL','queued reply 2','{}'::jsonb,$7,'QUEUED','whatsapp','SESSION_TEXT')`,
          [`out_k1${RUN}`, ORG_ID, c.phone, c.userId, `test-kill-1-${RUN}`, `out_k2${RUN}`, `test-kill-2-${RUN}`]
        );
        const before = graph.sent.length;
        process.env.WHATSAPP_COMMERCE_AUTOMATION_ENABLED = "false";
        try {
          const r = await dispatchSessionMessage(`out_k1${RUN}`);
          assert.equal(r.status, "SUPPRESSED");
          assert.match(String(r.reason), /automation is switched off/);

          // Stored before the switch went off, processed after: nothing happens.
          await pool.query(
            `INSERT INTO whatsapp_inbound_messages (wa_message_id, contact_key, from_user_id, from_phone, message_type, wa_timestamp, message_json)
             VALUES ($1,$2,$2,$3,'order',NOW(),$4::jsonb)`,
            [`wamid.KILL${RUN}`, c.userId, c.phone, JSON.stringify({ type: "order", text: null, order: { catalogId: CATALOG, text: null, items: [{ retailerId: "ga", quantity: 1, itemPrice: 499, currency: "INR" }] } })]
          );
          const processed = await processInboundForContacts([c.userId]);
          assert.equal(processed.processed, 0);
          assert.equal(await checkoutOf(c), undefined, "no checkout created while off");

          const sweep = await runCommerceSweep();
          assert.ok(sweep.suppressed >= 1);
          const [k2] = (await pool.query("SELECT status, failure_reason FROM communication_outbox WHERE id = $1", [`out_k2${RUN}`])).rows;
          assert.equal(k2.status, "SUPPRESSED");
          assert.equal(graph.sent.length, before, "nothing sent while off");
        } finally {
          process.env.WHATSAPP_COMMERCE_AUTOMATION_ENABLED = "true";
        }
        // Turned back on an hour later: the old message is not answered late; it is flagged for a person.
        await pool.query("UPDATE whatsapp_inbound_messages SET received_at = NOW() - INTERVAL '2 hours' WHERE wa_message_id = $1", [`wamid.KILL${RUN}`]);
        const resumed = await runCommerceSweep();
        assert.ok(resumed.stale >= 1);
        const [stale] = (await pool.query("SELECT status, needs_human FROM whatsapp_inbound_messages WHERE wa_message_id = $1", [`wamid.KILL${RUN}`])).rows;
        assert.deepEqual([stale.status, stale.needs_human], ["STALE", true]);
        assert.equal(graph.sent.length, before);
      });

      await t.test("operational checks surface unmapped products, refused carts, backlog and delivery problems", async () => {
        const all = await getWhatsAppOperationalChecks(null);
        const by = Object.fromEntries(all.checks.map((c) => [c.key, c]));
        assert.deepEqual(Object.keys(by).sort(), [
          "DOCUMENT_TEMPLATE",
          "FAILED_DOCUMENT_DELIVERY",
          "INBOUND_BACKLOG",
          "PAYMENT_VERIFICATION",
          "STUCK_PDF_DELIVERY",
          "UNMAPPED_PRODUCT"
        ]);
        assert.equal(by.UNMAPPED_PRODUCT!.status, "CRITICAL");
        assert.ok(by.UNMAPPED_PRODUCT!.samples.some((x) => x.includes(`nope-${RUN}`)), "names the missing retailer ID");
        assert.equal(by.INBOUND_BACKLOG!.status, "CRITICAL", "the STALE message is visible");
        assert.equal(by.DOCUMENT_TEMPLATE!.status, "OK");
        assert.equal(by.FAILED_DOCUMENT_DELIVERY!.status, "CRITICAL", "the STOP customer's suppressed pass is visible");
        assert.equal(all.status, "CRITICAL");

        // A pass stuck in flight shows up as stuck delivery for that organisation.
        const stuck = await pool.query(
          `UPDATE communication_outbox SET status = 'UNCERTAIN' WHERE id = (
             SELECT id FROM communication_outbox WHERE organization_id = $1 AND message_kind = 'PASS_DOCUMENT' AND status = 'SENT' LIMIT 1)
           RETURNING id`,
          [ORG_ID]
        );
        const mine = await getWhatsAppOperationalChecks(ORG_ID);
        const stuckCheck = mine.checks.find((c) => c.key === "STUCK_PDF_DELIVERY")!;
        assert.equal(stuckCheck.status, "CRITICAL");
        assert.ok(stuckCheck.samples.includes(`UNCERTAIN ${stuck.rows[0].id}`));
        assert.equal(mine.checks.find((c) => c.key === "UNMAPPED_PRODUCT")!.status, "CRITICAL", "the organisation maps products in that catalog");
        const other = await getWhatsAppOperationalChecks("org-unrelated-to-this-catalog");
        assert.equal(other.checks.find((c) => c.key === "UNMAPPED_PRODUCT")!.status, "OK", "other organisations don't see it");
        assert.equal(other.checks.find((c) => c.key === "STUCK_PDF_DELIVERY")!.status, "OK");

        delete process.env.WHATSAPP_PASS_TEMPLATE_NAME;
        try {
          const noTemplate = await getWhatsAppOperationalChecks(ORG_ID);
          assert.equal(noTemplate.checks.find((c) => c.key === "DOCUMENT_TEMPLATE")!.status, "CRITICAL");
        } finally {
          process.env.WHATSAPP_PASS_TEMPLATE_NAME = "pass_delivery_test";
        }
      });

      await t.test("only the backend changes payment state: no customer message can confirm a booking", async () => {
        const claims = await pool.query(
          "SELECT state FROM whatsapp_checkouts WHERE contact_key = ANY($1::text[]) AND state IN ('PAYMENT_VERIFIED','PASS_QUEUED','PASS_SENT')",
          [allowlist]
        );
        const confirmedBookings = await pool.query(
          `SELECT count(*)::int AS n FROM bookings b JOIN whatsapp_checkouts w ON w.booking_id = b.id
            WHERE b.status = 'CONFIRMED' AND b.payment_verified_by IS DISTINCT FROM $1`,
          [OWNER.id]
        );
        assert.equal(confirmedBookings.rows[0].n, 0, "every confirmed WhatsApp booking was verified by the organiser");
        assert.ok(claims.rowCount! >= 1);
      });
    } finally {
      setPassRendererForTests(null);
      graph.restore();
      for (const k of ENV_KEYS) {
        if (prevEnv[k] === undefined) delete process.env[k];
        else process.env[k] = prevEnv[k];
      }
      await resetPoolForTests();
    }
  }
);
