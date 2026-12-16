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
import { listDeliveryIssues, outboxCallbackData, resolveUncertainDelivery } from "../src/lib/outboxRecovery.ts";
import {
  PASS_DELIVERY_MAX_ATTEMPTS,
  PASS_TEMPLATE_MISSING_REASON,
  dispatchPassDelivery,
  passDeliveryIdempotencyKey,
  processDuePassDeliveries,
  runPassDeliverySweep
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
  let failMode: null | "reject" | "error500" | "throw" = null;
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
    if (failMode === "throw") throw new TypeError("fetch failed: socket hang up");
    if (failMode === "error500") return Response.json({ error: { code: 131000, message: "Something went wrong" } }, { status: 500 });
    if (failMode === "reject") return Response.json({ error: { code: 131009, message: "(#131009) Parameter value is not valid" } }, { status: 400 });
    return Response.json({ messages: [{ id: `wamid.TEST${calls.length}` }] });
  }) as typeof fetch;
  return {
    calls,
    sends: () => calls.filter((c) => c.kind === "messages").length,
    setFailMode: (v: null | "reject" | "error500" | "throw") => {
      failMode = v;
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

      /** Approve a fresh claimed booking with Meta behaving as told; returns the booking and its pass row. */
      const approveWith = async (who: string, mode: null | "reject" | "error500" | "throw") => {
        const b = await book(who);
        const u = utr("PASSREC");
        await submitAttendeeUpiClaim(b.id, { claimedPaid: true, transactionRef: u }, who);
        graph.setFailMode(mode);
        try {
          const res = await decidePaymentClaim(ORG_ID, "EVENT_TICKET", b.id, approve(b, u), OWNER);
          assert.equal(res.outcome, "APPROVED", "payment approval never depends on delivery");
        } finally {
          graph.setFailMode(null);
        }
        const [row] = await outboxFor(b.id);
        return { b, row: row! };
      };
      const templateSends = () => graph.calls.filter((c) => c.kind === "messages" && (c.body as { type?: string }).type === "template").length;
      const statusWebhook = (id: string, status: string, opaque?: string) =>
        processWhatsAppWebhookPayload({
          entry: [{ changes: [{ value: { statuses: [{ id, status, ...(opaque ? { biz_opaque_callback_data: opaque } : {}) }] } }] }]
        } as never);
      const age = (id: string, col: "send_started_at" | "provider_attempted_at") =>
        pool.query(`UPDATE communication_outbox SET ${col} = NOW() - INTERVAL '20 minutes' WHERE id = $1`, [id]);

      await t.test("provider rejection (4xx) is a definite failure: visible, then retried and sent once", async () => {
        const { row } = await approveWith("usr-passpg-reject", "reject");
        assert.equal(row.status, "FAILED");
        assert.match(String(row.failure_reason), /Template send failed \(Meta HTTP 400: code 131009/);
        assert.doesNotMatch(String(row.failure_reason), /test-access-token/);
        assert.equal(Number(row.attempt_count), 1);
        assert.ok(row.next_retry_at, "retry scheduled");
        const sends = graph.calls.filter((c) => c.kind === "messages");
        assert.equal((sends.at(-1)!.body as { biz_opaque_callback_data?: string }).biz_opaque_callback_data, outboxCallbackData(String(row.id)));

        const retried = await dispatchPassDelivery(String(row.id));
        assert.equal(retried.status, "SENT");
        const [sent] = await outboxFor(row.booking_id);
        assert.equal(sent!.status, "SENT");
        assert.equal(Number(sent!.attempt_count), 2);
        assert.equal(await dispatchPassDelivery(String(sent!.id)).then((r) => r.status), "SKIPPED");
      });

      await t.test("an ambiguous provider response (5xx) is UNCERTAIN: never resent automatically; the status webhook settles it", async () => {
        const { row } = await approveWith("usr-passpg-500", "error500");
        assert.equal(row.status, "UNCERTAIN");
        assert.match(String(row.failure_reason), /outcome unknown \(Meta HTTP 500/);
        assert.ok(row.provider_attempted_at);
        const before = templateSends();
        assert.equal((await dispatchPassDelivery(String(row.id))).status, "SKIPPED");
        await processDuePassDeliveries(ORG_ID);
        await runPassDeliverySweep();
        assert.equal(templateSends(), before, "no automatic resend of a possibly delivered pass");
        const issues = await listDeliveryIssues(ORG_ID, PASS_DELIVERY_MAX_ATTEMPTS);
        assert.equal(issues.find((i) => i.id === row.id)?.action, "RESOLVE", "visible to the organiser");

        // Meta did accept it: its status webhook (matched by biz_opaque_callback_data) records the delivery.
        await statusWebhook("wamid.LATE500", "delivered", outboxCallbackData(String(row.id)));
        const [settled] = await outboxFor(row.booking_id);
        assert.equal(settled!.status, "DELIVERED");
        assert.equal(settled!.provider_message_id, "wamid.LATE500");
        assert.equal(templateSends(), before);
      });

      await t.test("no answer at all (network error) is UNCERTAIN; an organiser can approve one resend or mark it delivered", async () => {
        const { row } = await approveWith("usr-passpg-throw", "throw");
        assert.equal(row.status, "UNCERTAIN");
        assert.match(String(row.failure_reason), /No answer from WhatsApp/);
        const before = templateSends();
        await assert.rejects(resolveUncertainDelivery("org-someone-else", String(row.id), "RESEND", OWNER, PASS_DELIVERY_MAX_ATTEMPTS));
        await resolveUncertainDelivery(ORG_ID, String(row.id), "RESEND", OWNER, PASS_DELIVERY_MAX_ATTEMPTS);
        await processDuePassDeliveries(ORG_ID);
        await processDuePassDeliveries(ORG_ID);
        const [resent] = await outboxFor(row.booking_id);
        assert.equal(resent!.status, "SENT");
        assert.equal(templateSends(), before + 1, "exactly one approved resend");

        const other = await approveWith("usr-passpg-throw2", "throw");
        await resolveUncertainDelivery(ORG_ID, String(other.row.id), "MARK_DELIVERED", OWNER, PASS_DELIVERY_MAX_ATTEMPTS);
        const [closed] = await outboxFor(other.b.id);
        assert.equal(closed!.status, "SENT");
        assert.match(String(closed!.failure_reason), /Marked delivered by/);
      });

      await t.test("a dispatcher that crashed before contacting WhatsApp is requeued by the sweep and sent once", async () => {
        const { row } = await approveWith("usr-passpg-crash-before", "reject");
        // Simulate: a dispatcher claimed the row and died before calling Meta.
        await pool.query(
          "UPDATE communication_outbox SET status = 'SENDING', provider_attempted_at = NULL, send_started_at = NOW() - INTERVAL '20 minutes' WHERE id = $1",
          [row.id]
        );
        const before = templateSends();
        const sweep = await runPassDeliverySweep();
        assert.ok(sweep.requeued >= 1);
        const [after] = await outboxFor(row.booking_id);
        assert.equal(after!.status, "SENT", "requeued and delivered by the same sweep");
        assert.equal(templateSends(), before + 1);
      });

      await t.test("a dispatcher that crashed after calling WhatsApp becomes UNCERTAIN, never resent", async () => {
        const { row } = await approveWith("usr-passpg-crash-after", "reject");
        await pool.query(
          "UPDATE communication_outbox SET status = 'SENDING', send_started_at = NOW() - INTERVAL '21 minutes', provider_attempted_at = NOW() - INTERVAL '20 minutes' WHERE id = $1",
          [row.id]
        );
        const before = templateSends();
        await runPassDeliverySweep();
        const [after] = await outboxFor(row.booking_id);
        assert.equal(after!.status, "UNCERTAIN");
        assert.equal(templateSends(), before);
      });

      await t.test("database failure after WhatsApp accepted the pass: no resend, reconciled by the status webhook", async () => {
        const b = await book("usr-passpg-dbfail");
        const u = utr("PASSDBF");
        await submitAttendeeUpiClaim(b.id, { claimedPaid: true, transactionRef: u }, "usr-passpg-dbfail");
        // The database refuses to record SENT for this booking's pass (simulated outage after acceptance).
        await pool.query(`CREATE OR REPLACE FUNCTION nlz_test_block_sent() RETURNS trigger AS $$
          BEGIN IF NEW.status = 'SENT' AND NEW.booking_id = '${b.id}' THEN RAISE EXCEPTION 'simulated database outage'; END IF; RETURN NEW; END $$ LANGUAGE plpgsql`);
        await pool.query("CREATE TRIGGER nlz_test_block_sent BEFORE UPDATE ON communication_outbox FOR EACH ROW EXECUTE FUNCTION nlz_test_block_sent()");
        const before = templateSends();
        try {
          const res = await decidePaymentClaim(ORG_ID, "EVENT_TICKET", b.id, approve(b, u), OWNER);
          assert.equal(res.outcome, "APPROVED");
        } finally {
          await pool.query("DROP TRIGGER IF EXISTS nlz_test_block_sent ON communication_outbox");
          await pool.query("DROP FUNCTION IF EXISTS nlz_test_block_sent()");
        }
        assert.equal(templateSends(), before + 1, "WhatsApp accepted it once");
        const wamid = `wamid.TEST${graph.calls.length}`;
        let [row] = await outboxFor(b.id);
        assert.equal(row!.status, "SENDING", "not FAILED: a FAILED row would be resent");
        assert.equal(row!.provider_message_id, null);
        assert.equal((await loadBookingForPasses(b.id))!.status, "CONFIRMED", "the verified payment stands");

        await age(String(row!.id), "provider_attempted_at");
        await runPassDeliverySweep();
        [row] = await outboxFor(b.id);
        assert.equal(row!.status, "UNCERTAIN");
        assert.equal(templateSends(), before + 1, "never resent");

        await statusWebhook(wamid, "sent", outboxCallbackData(String(row!.id)));
        await statusWebhook(wamid, "read");
        await statusWebhook(wamid, "delivered");
        await statusWebhook(wamid, "sent");
        [row] = await outboxFor(b.id);
        assert.equal(row!.provider_message_id, wamid);
        assert.equal(row!.status, "READ", "statuses only move forward");
        assert.equal(templateSends(), before + 1);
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
