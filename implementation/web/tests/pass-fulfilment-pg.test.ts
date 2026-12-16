/**
 * WhatsApp-to-PDF pass fulfilment on real PostgreSQL, end to end through the
 * existing services: direct organiser UPI claim -> organiser verification ->
 * tickets -> on-demand PDF -> WhatsApp document-template delivery via the
 * communication outbox -> Meta status webhooks -> staff scan.
 *
 * Meta's Graph API is stubbed (no network). Runs only with TEST_DATABASE_URL
 * pointing at an isolated local database.
 */
import assert from "node:assert/strict";
import test from "node:test";
import jsQR from "jsqr";
import { PDFDocument, decodePDFRawStream, type PDFArray, type PDFRawStream } from "pdf-lib";
import { ensureSchemaBootstrapped } from "../src/lib/bootstrapDb.ts";
import { processWhatsAppWebhookPayload } from "../src/lib/crmCommsService.ts";
import { getPool, resetPoolForTests } from "../src/lib/db.ts";
import { upsertOrganiserEvent, verifyAndCheckInTicket } from "../src/lib/operationsStore.ts";
import {
  createWalletAccessToken,
  submitAttendeeUpiClaim,
  upsertOrganiserPaymentProfile
} from "../src/lib/organiserPaymentService.ts";
import {
  PASS_TEMPLATE_MISSING_REASON,
  dispatchPassDelivery,
  passDeliveryIdempotencyKey,
  processDuePassDeliveries
} from "../src/lib/passDeliveryService.ts";
import {
  loadBookingForPasses,
  passPrintability,
  renderBookingPassesPdf,
  resolvePassAccess
} from "../src/lib/passPdfService.ts";
import { verifyQrPayload } from "../src/lib/auth.ts";
import { decidePaymentClaim } from "../src/lib/paymentInboxService.ts";
import { createDemoBooking } from "../src/lib/repository.ts";

const TEST_DB_URL = process.env.TEST_DATABASE_URL?.trim();
if (TEST_DB_URL) {
  const host = new URL(TEST_DB_URL).hostname;
  if (!["127.0.0.1", "localhost", ""].includes(host)) {
    throw new Error(`Refusing to run PG integration test against non-local host: ${host}`);
  }
}

const ORG_ID = "org-nightlifez-originals";
const OTHER_ORG = "org-pass-pg-other";
const OWNER = { id: "usr-pass-pg-owner", email: "owner@pass-pg.test", role: "organiser_owner" };
const RUN = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
let n = 0;
const utr = (p: string) => `${p}${Date.now().toString().slice(-7)}${++n}`;

const ENV_KEYS = [
  "DATABASE_URL",
  "NIGHTLIFEZ_AUTH_SECRET",
  "PASS_PDF_ENABLED",
  "WHATSAPP_PASS_DELIVERY_ENABLED",
  "WHATSAPP_ENABLED",
  "WHATSAPP_PHONE_NUMBER_ID",
  "WHATSAPP_ACCESS_TOKEN",
  "WHATSAPP_PASS_TEMPLATE_NAME",
  "WHATSAPP_PASS_TEMPLATE_LANGUAGE"
] as const;

interface GraphCall {
  url: string;
  kind: "media" | "messages";
  body: unknown;
}

/** Stub for graph.facebook.com: records calls, answers like Meta, can be told to fail. */
function installGraphStub() {
  const calls: GraphCall[] = [];
  let failSends = false;
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (!url.startsWith("https://graph.facebook.com/")) return realFetch(input, init);
    if (url.endsWith("/media")) {
      const form = init?.body as FormData;
      const file = form.get("file") as Blob;
      const head = Buffer.from(await file.slice(0, 5).arrayBuffer()).toString("latin1");
      calls.push({ url, kind: "media", body: { type: form.get("type"), head, size: file.size } });
      return Response.json({ id: `media_${calls.length}` });
    }
    const body = JSON.parse(String(init?.body));
    calls.push({ url, kind: "messages", body });
    if (failSends) return Response.json({ error: { code: 131000, message: "Something went wrong" } }, { status: 500 });
    return Response.json({ messages: [{ id: `wamid.TEST${calls.length}` }] });
  }) as typeof fetch;
  return {
    calls,
    sends: () => calls.filter((c) => c.kind === "messages" && !failSends).length,
    setFailSends: (v: boolean) => {
      failSends = v;
    },
    restore: () => {
      globalThis.fetch = realFetch;
    }
  };
}

function session(userId: string, assignments: Array<{ role: string; organizationId?: string | null }> = []) {
  return {
    user: { id: userId, email: `${userId}@pass-pg.test`, fullName: userId, phone: null, preferredCitySlug: "bengaluru", favoriteCategories: [], status: "ACTIVE", createdAt: new Date().toISOString() },
    assignments: assignments.map((a, i) => ({
      id: `ra_${userId}_${i}`,
      userId,
      role: a.role,
      organizationId: a.organizationId ?? null,
      venueSlug: null,
      eventId: null,
      grantedBy: null,
      createdAt: new Date().toISOString()
    })),
    roles: assignments.map((a) => a.role)
  } as never;
}

async function qrFromPdf(bytes: Uint8Array): Promise<string | null> {
  const doc = await PDFDocument.load(bytes);
  const page = doc.getPage(0);
  const { width, height } = page.getSize();
  const contents = page.node.Contents() as unknown as PDFArray;
  let stream = "";
  for (let i = 0; i < contents.size(); i++) {
    stream += new TextDecoder().decode(decodePDFRawStream(doc.context.lookup(contents.get(i)) as PDFRawStream).decode());
  }
  const scale = 3;
  const w = Math.ceil(width * scale);
  const h = Math.ceil(height * scale);
  const data = new Uint8ClampedArray(w * h * 4).fill(255);
  for (const block of stream.split(/\nQ\n|\nQ$/)) {
    if (!/(^|\n)0 0 0 rg\n/.test(block)) continue;
    const cm = block.match(/1 0 0 1 (-?[\d.]+) (-?[\d.]+) cm/);
    const far = [...block.matchAll(/\n(-?[\d.]+) (-?[\d.]+) l/g)].map((m) => [Number(m[1]), Number(m[2])]);
    if (!cm || far.length === 0) continue;
    const x = Number(cm[1]);
    const y = Number(cm[2]);
    const rw = Math.max(...far.map((p) => p[0]!));
    const rh = Math.max(...far.map((p) => p[1]!));
    for (let py = Math.round((height - (y + rh)) * scale); py < Math.round((height - y) * scale); py++) {
      for (let px = Math.round(x * scale); px < Math.round((x + rw) * scale); px++) {
        const i = (py * w + px) * 4;
        data[i] = data[i + 1] = data[i + 2] = 0;
      }
    }
  }
  return jsQR(data, w, h)?.data ?? null;
}

test(
  "PostgreSQL PDF pass fulfilment: verified payment -> one PDF pass on WhatsApp -> single-use scan",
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
    process.env.WHATSAPP_PASS_TEMPLATE_NAME = "pass_delivery_test";
    process.env.WHATSAPP_PASS_TEMPLATE_LANGUAGE = "en";
    const graph = installGraphStub();
    await resetPoolForTests();
    const pool = getPool();
    assert.ok(pool);

    try {
      await ensureSchemaBootstrapped(pool);
      await upsertOrganiserPaymentProfile(
        ORG_ID,
        { upiEnabled: true, upiId: "pass.pg@okaxis", payeeDisplayName: "Pass PG", paymentInstructions: "Add ref" },
        OWNER
      );
      const evt = await upsertOrganiserEvent(
        {
          organizationId: ORG_ID,
          venueSlug: "skyline-amphitheatre-bengaluru",
          title: `Pass PG Meetup ${RUN}`,
          category: "music",
          citySlug: "bengaluru",
          dateLabel: "Sat, 27 Nov 2027 • 8:00 PM",
          startsAt: "2027-11-27T14:30:00.000Z",
          endsAt: "2027-11-27T21:00:00.000Z",
          lifecycleStatus: "PUBLISHED",
          summary: "PDF pass fulfilment PG verification event.",
          tiers: [{ sectionId: "sec-vip", name: "Meetup Pass", description: "General", priceInr: 555, totalQuota: 200, maxPerOrder: 4 }]
        },
        OWNER
      );
      const tier = evt.tiers[0]!;
      const book = (userId: string, qty = 1) =>
        createDemoBooking(
          {
            eventSlug: evt.slug,
            attendeeName: `Pass Buyer ${userId}`,
            attendeeEmail: `${userId}@pass-pg.test`,
            attendeePhone: "+919800011122",
            items: [{ tierId: tier.id, quantity: qty }],
            paymentChannel: "ORGANISER_UPI",
            idempotencyKey: `passpg-${RUN}-${userId}-${++n}`
          },
          { userId }
        );
      const approve = (b: { totalInr: number; referenceCode: string }, u: string) => ({
        decision: "APPROVE",
        bankCreditConfirmed: true,
        expectedAmountInr: b.totalInr,
        expectedReferenceCode: b.referenceCode,
        expectedUtr: u
      });
      const outboxFor = async (bookingId: string) =>
        (await pool.query("SELECT * FROM communication_outbox WHERE booking_id = $1", [bookingId])).rows;

      await t.test("a UTR claim alone issues no tickets, no PDF and no WhatsApp message", async () => {
        const b = await book("usr-passpg-unverified");
        await submitAttendeeUpiClaim(b.id, { claimedPaid: true, transactionRef: utr("PASSUNV") }, "usr-passpg-unverified");
        const loaded = (await loadBookingForPasses(b.id))!;
        assert.equal(loaded.status, "AWAITING_PAYMENT_VERIFICATION");
        assert.equal((loaded.tickets ?? []).length, 0);
        assert.equal(passPrintability(loaded), "NOT_READY");
        const r = await renderBookingPassesPdf(b.id);
        assert.deepEqual(r, { ok: false, reason: "NOT_READY" });
        assert.equal((await outboxFor(b.id)).length, 0);
        assert.equal(graph.calls.length, 0, "Meta never called for an unverified payment");
      });

      let paidId = "";
      let paidApproval: Record<string, unknown> = {};
      await t.test("organiser approval delivers exactly one PDF pass via the approved document template", async () => {
        const b = await book("usr-passpg-paid", 2);
        const u = utr("PASSOK");
        await submitAttendeeUpiClaim(b.id, { claimedPaid: true, transactionRef: u }, "usr-passpg-paid");
        const res = await decidePaymentClaim(ORG_ID, "EVENT_TICKET", b.id, approve(b, u), OWNER);
        assert.equal(res.outcome, "APPROVED");
        paidId = b.id;
        paidApproval = approve(b, u);

        const rows = await outboxFor(b.id);
        assert.equal(rows.length, 1);
        const row = rows[0]!;
        assert.equal(row.message_kind, "PASS_DOCUMENT");
        assert.equal(row.idempotency_key, passDeliveryIdempotencyKey(b.id));
        assert.equal(row.status, "SENT");
        assert.match(String(row.provider_message_id), /^wamid\./);
        assert.equal(row.recipient_phone, "+919800011122");

        const media = graph.calls.filter((c) => c.kind === "media");
        const sends = graph.calls.filter((c) => c.kind === "messages");
        assert.equal(media.length, 1);
        assert.equal(sends.length, 1);
        assert.deepEqual(media[0]!.body, { ...(media[0]!.body as object), type: "application/pdf", head: "%PDF-" });
        const msg = sends[0]!.body as {
          type: string;
          to: string;
          template: { name: string; components: Array<{ type: string; parameters: Array<Record<string, unknown>> }> };
        };
        assert.equal(msg.type, "template", "never a free-form document");
        assert.equal(msg.to, "919800011122");
        assert.equal(msg.template.name, "pass_delivery_test");
        const header = msg.template.components.find((c) => c.type === "header")!;
        assert.equal(header.parameters[0]!.type, "document");
        assert.equal((header.parameters[0]!.document as { id: string }).id, "media_1");
        const body = msg.template.components.find((c) => c.type === "body")!;
        assert.deepEqual(
          body.parameters.map((p) => p.text),
          ["Pass", `Pass PG Meetup ${RUN}`.slice(0, 60), b.referenceCode]
        );
        const serialized = JSON.stringify(msg);
        assert.doesNotMatch(serialized, new RegExp(u), "UTR never sent to the customer channel");
      });

      await t.test("repeat approvals, dispatches and retries never send a second pass", async () => {
        const before = graph.calls.length;
        const again = await Promise.allSettled(
          Array.from({ length: 4 }, () => decidePaymentClaim(ORG_ID, "EVENT_TICKET", paidId, paidApproval, OWNER))
        );
        for (const r of again) assert.equal(r.status === "fulfilled" && r.value.outcome, "ALREADY_CONFIRMED");
        const [row] = await outboxFor(paidId);
        const racing = await Promise.all(Array.from({ length: 5 }, () => dispatchPassDelivery(String(row!.id))));
        assert.ok(racing.every((r) => r.status === "SKIPPED"), JSON.stringify(racing));
        await processDuePassDeliveries(ORG_ID);
        assert.equal(graph.calls.length, before, "no further Meta calls");
        assert.equal((await outboxFor(paidId)).length, 1);
      });

      await t.test("repeated Meta status webhooks update the row and never trigger a resend", async () => {
        const [row] = await outboxFor(paidId);
        const wamid = String(row!.provider_message_id);
        const before = graph.calls.length;
        const payload = (status: string) => ({ entry: [{ changes: [{ value: { statuses: [{ id: wamid, status }] } }] }] });
        for (const s of ["delivered", "delivered", "read", "read"]) await processWhatsAppWebhookPayload(payload(s));
        const [after] = await outboxFor(paidId);
        assert.equal(after!.status, "READ");
        assert.ok(after!.delivered_at);
        await processDuePassDeliveries(ORG_ID);
        assert.equal(graph.calls.length, before);
      });

      await t.test("the delivered PDF's QR is the signed NLZ1 token: first scan admits, second is rejected", async () => {
        const rendered = await renderBookingPassesPdf(paidId);
        assert.ok(rendered.ok);
        assert.equal(Buffer.from(rendered.bytes.subarray(0, 5)).toString("latin1"), "%PDF-");
        const token = await qrFromPdf(rendered.bytes);
        assert.ok(token);
        const parsed = verifyQrPayload(token);
        assert.equal(parsed.validFormat, true);
        const ticket = rendered.booking.tickets!.find((t) => t.qrToken === token);
        assert.ok(ticket, "QR belongs to one of the booking's tickets");

        const staff = { id: OWNER.id, email: OWNER.email };
        const first = await verifyAndCheckInTicket({ eventId: evt.id, ticketCodeOrToken: token, deviceId: "pass-pg" }, staff);
        assert.equal(first.valid, true);
        assert.equal(first.result, "VALID");
        const second = await verifyAndCheckInTicket({ eventId: evt.id, ticketCodeOrToken: token, deviceId: "pass-pg" }, staff);
        assert.equal(second.valid, false);
        assert.equal(second.result, "ALREADY_USED");

        const usedPdf = await renderBookingPassesPdf(paidId);
        assert.ok(usedPdf.ok, "a checked-in ticket still renders, marked CHECKED IN");
      });

      await t.test("only the owner, the booking's wallet holder or that organisation's staff may download", async () => {
        const booking = (await loadBookingForPasses(paidId))!;
        const other = (await book("usr-passpg-other"))!;
        const wallet = createWalletAccessToken(booking.id, booking.referenceCode);
        const otherWallet = createWalletAccessToken(other.id, other.referenceCode);
        const anon = { user: null, assignments: [], roles: [] } as never;

        assert.equal(resolvePassAccess(session("usr-passpg-paid"), undefined, booking).allowed, true);
        assert.equal(resolvePassAccess(session("usr-passpg-stranger"), undefined, booking).allowed, false);
        assert.equal(resolvePassAccess(anon, undefined, booking).allowed, false);
        assert.equal(resolvePassAccess(anon, wallet, booking).allowed, true);
        assert.equal(resolvePassAccess(anon, otherWallet, booking).allowed, false, "wallet for booking B cannot open booking A");
        assert.equal(resolvePassAccess(anon, `${wallet}x`, booking).allowed, false, "tampered wallet token");
        assert.equal(
          resolvePassAccess(session("usr-passpg-org", [{ role: "organiser_owner", organizationId: ORG_ID }]), undefined, booking).allowed,
          true
        );
        assert.equal(
          resolvePassAccess(session("usr-passpg-otherorg", [{ role: "organiser_owner", organizationId: OTHER_ORG }]), undefined, booking).allowed,
          false,
          "organiser of another organisation"
        );
      });

      await t.test("cancelled or refunded bookings get no pass and no delivery", async () => {
        for (const status of ["CANCELLED", "REFUNDED"]) {
          const b = await book(`usr-passpg-${status.toLowerCase()}`);
          const u = utr(`PASS${status.slice(0, 3)}`);
          await submitAttendeeUpiClaim(b.id, { claimedPaid: true, transactionRef: u }, `usr-passpg-${status.toLowerCase()}`);
          // Approve with delivery switched off, then cancel/refund before the queued send.
          process.env.WHATSAPP_PASS_DELIVERY_ENABLED = "false";
          await decidePaymentClaim(ORG_ID, "EVENT_TICKET", b.id, approve(b, u), OWNER);
          process.env.WHATSAPP_PASS_DELIVERY_ENABLED = "true";
          const { enqueuePassDelivery } = await import("../src/lib/passDeliveryService.ts");
          const queued = await enqueuePassDelivery((await loadBookingForPasses(b.id))!);
          assert.equal(queued.status, "QUEUED");
          await pool.query("UPDATE bookings SET status = $2, payment_status = $2 WHERE id = $1", [b.id, status]);

          const loaded = (await loadBookingForPasses(b.id))!;
          assert.equal(passPrintability(loaded), "GONE");
          assert.deepEqual(await renderBookingPassesPdf(b.id), { ok: false, reason: "GONE" });
          const before = graph.calls.length;
          const r = await dispatchPassDelivery(queued.outboxId!);
          assert.equal(r.status, "SUPPRESSED");
          assert.equal(graph.calls.length, before, `no Meta call for a ${status} booking`);
        }
      });

      await t.test("a failed WhatsApp send is visible on the outbox row and retryable once fixed", async () => {
        const b = await book("usr-passpg-retry");
        const u = utr("PASSRETRY");
        await submitAttendeeUpiClaim(b.id, { claimedPaid: true, transactionRef: u }, "usr-passpg-retry");
        graph.setFailSends(true);
        await decidePaymentClaim(ORG_ID, "EVENT_TICKET", b.id, approve(b, u), OWNER);
        graph.setFailSends(false);
        const [failed] = await outboxFor(b.id);
        assert.equal(failed!.status, "FAILED");
        assert.match(String(failed!.failure_reason), /Template send failed \(Meta HTTP 500: code 131000/);
        assert.doesNotMatch(String(failed!.failure_reason), /test-access-token/);
        assert.equal(Number(failed!.attempt_count), 1);
        assert.ok(failed!.next_retry_at, "retry scheduled");

        const retried = await dispatchPassDelivery(String(failed!.id));
        assert.equal(retried.status, "SENT");
        const [sent] = await outboxFor(b.id);
        assert.equal(sent!.status, "SENT");
        assert.equal(Number(sent!.attempt_count), 2);
        assert.equal(await dispatchPassDelivery(String(sent!.id)).then((r) => r.status), "SKIPPED");
      });

      await t.test("a missing approved template is reported as a launch blocker, not as success", async () => {
        delete process.env.WHATSAPP_PASS_TEMPLATE_NAME;
        try {
          const b = await book("usr-passpg-notemplate");
          const u = utr("PASSNOTPL");
          await submitAttendeeUpiClaim(b.id, { claimedPaid: true, transactionRef: u }, "usr-passpg-notemplate");
          const before = graph.calls.length;
          await decidePaymentClaim(ORG_ID, "EVENT_TICKET", b.id, approve(b, u), OWNER);
          const [row] = await outboxFor(b.id);
          assert.equal(row!.status, "FAILED");
          assert.equal(row!.failure_reason, PASS_TEMPLATE_MISSING_REASON);
          assert.equal(row!.provider_message_id, null);
          assert.equal(graph.calls.length, before, "nothing sent without the approved template");
        } finally {
          process.env.WHATSAPP_PASS_TEMPLATE_NAME = "pass_delivery_test";
        }
      });
    } finally {
      graph.restore();
      for (const k of ENV_KEYS) {
        if (prevEnv[k] === undefined) delete process.env[k];
        else process.env[k] = prevEnv[k];
      }
      await resetPoolForTests();
    }
  }
);
