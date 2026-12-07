/**
 * Workstreams A + D: payment webhook replay / idempotency and proportional
 * refund-commission reconciliation (direct organiser UPI; no gateway).
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";
import { computeCommissionReversal } from "@nightlifez/shared";
import { resolveWebhookEventId } from "../src/lib/paymentOrderService.ts";

test("reversal arithmetic: cumulative, deterministic, capped, never negative", () => {
  // 30% + 30% + 40% of a ₹1000 payment against a ₹100 commission.
  let prevRev = 0;
  let prevRef = 0;
  const deltas: number[] = [];
  for (const r of [300, 300, 400]) {
    const out = computeCommissionReversal({ totalCommissionInr: 100, previousReversedInr: prevRev, previousRefundedInr: prevRef, paidInr: 1000, refundedInr: r });
    deltas.push(out.deltaInr);
    prevRev = out.targetReversedInr;
    prevRef = out.cumulativeRefundedInr;
  }
  assert.deepEqual(deltas, [30, 30, 40]);
  assert.equal(prevRev, 100);

  // Rounding: ₹101 commission, refunds 333/333/334 -> 33, 34, 34 (sum exactly 101).
  prevRev = 0;
  prevRef = 0;
  const d2: number[] = [];
  for (const r of [333, 333, 334]) {
    const out = computeCommissionReversal({ totalCommissionInr: 101, previousReversedInr: prevRev, previousRefundedInr: prevRef, paidInr: 1000, refundedInr: r });
    d2.push(out.deltaInr);
    prevRev = out.targetReversedInr;
    prevRef = out.cumulativeRefundedInr;
  }
  assert.deepEqual(d2, [33, 34, 34]);
  assert.equal(d2.reduce((a, b) => a + b, 0), 101);

  // Over-refund is capped at the payment; reversal never exceeds the commission.
  const over = computeCommissionReversal({ totalCommissionInr: 100, previousReversedInr: 60, previousRefundedInr: 600, paidInr: 1000, refundedInr: 5000 });
  assert.equal(over.targetReversedInr, 100);
  assert.equal(over.deltaInr, 40);
  assert.equal(over.fullyReversed, true);
  // Full reversal (cancel / reject) without an amount.
  const full = computeCommissionReversal({ totalCommissionInr: 250, previousReversedInr: 0, previousRefundedInr: 0, paidInr: 0 });
  assert.deepEqual([full.targetReversedInr, full.deltaInr, full.fullyReversed], [250, 250, true]);
  // Monotonic: never negative even with inconsistent prior state.
  const mono = computeCommissionReversal({ totalCommissionInr: 100, previousReversedInr: 80, previousRefundedInr: 100, paidInr: 1000, refundedInr: 1 });
  assert.equal(mono.deltaInr, 0);
  assert.ok(mono.targetReversedInr >= 80);
});

test("webhook identity comes only from signed material", () => {
  const hash = "a".repeat(64);
  assert.equal(resolveWebhookEventId({ id: "evt_1" }, hash, null), "evt_1");
  assert.equal(resolveWebhookEventId({ id: "evt_1" }, hash, "evt_1"), "evt_1");
  assert.throws(() => resolveWebhookEventId({ id: "evt_1" }, hash, "evt_forged"), /does not match the signed payload/);
  // No signed id: an unsigned header can never mint a fresh identity for the same body.
  assert.equal(resolveWebhookEventId({}, hash, "hdr_a"), `sha256:${hash}`);
  assert.equal(resolveWebhookEventId({}, hash, "hdr_b"), `sha256:${hash}`);
});

const TEST_DB_URL = process.env.TEST_DATABASE_URL?.trim();
const ORG_ID = "org-nightlifez-originals";
const OWNER = { id: "usr-organiser-owner", email: "organiser@nightlifez.test", role: "organiser_owner" };

test(
  "Postgres: duplicate, concurrent, replayed, reordered, delayed and invalid webhooks; partial refund reconciliation",
  { skip: !TEST_DB_URL ? "Set TEST_DATABASE_URL to an isolated test Postgres DB to run" : false },
  async () => {
    const saved = { ...process.env };
    const { resetPoolForTests, getPool } = await import("../src/lib/db.ts");
    const { ensureSchemaBootstrapped } = await import("../src/lib/bootstrapDb.ts");
    const { processRawPaymentWebhook } = await import("../src/lib/paymentOrderService.ts");
    const growth = await import("../src/lib/growthEngineService.ts");
    const ops = await import("../src/lib/operationsStore.ts");
    const pay = await import("../src/lib/organiserPaymentService.ts");
    const repo = await import("../src/lib/repository.ts");
    try {
      for (const k of ["VERCEL", "VERCEL_ENV", "NIGHTLIFEZ_DEMO_MODE"]) delete process.env[k];
      process.env.NIGHTLIFEZ_ENV = "test";
      process.env.DATABASE_URL = TEST_DB_URL;
      process.env.NIGHTLIFEZ_AUTH_SECRET = "pg-test-auth-secret-32-bytes-minimum";
      process.env.PAYMENT_WEBHOOK_SECRET = "whsec_adversarial_test_0123456789";
      await resetPoolForTests();
      await getPool()!.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
      await resetPoolForTests();
      const pool = getPool()!;
      await ensureSchemaBootstrapped(pool);

      const sign = (body: string) => crypto.createHmac("sha256", process.env.PAYMENT_WEBHOOK_SECRET!).update(body, "utf8").digest("hex");
      const send = (body: object | string, header?: string) => {
        const raw = typeof body === "string" ? body : JSON.stringify(body);
        return processRawPaymentWebhook({ provider: "DIRECT_UPI", rawBody: raw, signatureHeader: sign(raw), eventIdHeader: header ?? null });
      };
      const count = async (sql: string, args: unknown[] = []) => Number((await pool.query(sql, args)).rows[0].cnt);

      // ---- fixture: 3 organiser-verified bookings attributed to one 10% promoter
      await pay.upsertOrganiserPaymentProfile(ORG_ID, { upiEnabled: true, upiId: "nightlifez@okaxis", payeeDisplayName: "Nightlifez Originals", paymentInstructions: "Pay via UPI." }, OWNER);
      const evt = await ops.upsertOrganiserEvent(
        {
          organizationId: ORG_ID,
          venueSlug: "skyline-amphitheatre-bengaluru",
          title: `Webhook Adversarial ${Date.now()}`,
          category: "music",
          citySlug: "bengaluru",
          dateLabel: "Sat, 28 Nov 2027 • 8:00 PM",
          startsAt: "2027-11-28T14:30:00.000Z",
          endsAt: "2027-11-28T21:00:00.000Z",
          lifecycleStatus: "PUBLISHED",
          summary: "Webhook adversarial fixture.",
          tiers: [{ sectionId: "sec-vip", name: "GA", description: "GA", priceInr: 1000, totalQuota: 20, maxPerOrder: 1 }]
        },
        OWNER
      );
      const code = `WHK${crypto.randomBytes(2).toString("hex").toUpperCase()}`;
      const promoter = await growth.upsertPromoter(
        { organizationId: ORG_ID, promoterType: "AFFILIATE", name: "Webhook Promoter", email: `${code.toLowerCase()}@promoter.test`, referralCode: code, commissionMode: "PERCENTAGE", commissionPercent: 10, commissionFlatInr: 0, holdDays: 0 },
        OWNER
      );
      const bookings = [];
      for (let i = 0; i < 3; i++) {
        const b = await repo.createDemoBooking({
          eventSlug: evt.slug,
          attendeeName: `Webhook Buyer ${i}`,
          attendeeEmail: `whbuyer_${i}_${code.toLowerCase()}@nightlifez.test`,
          referralCode: code,
          paymentChannel: "ORGANISER_UPI",
          items: [{ tierId: evt.tiers[0]!.id, quantity: 1 }]
        });
        await pay.submitAttendeeUpiClaim(b.id, { claimedPaid: true, transactionRef: `UTR${crypto.randomBytes(5).toString("hex").toUpperCase()}`, claimToken: pay.createUpiClaimToken(b.id, b.referenceCode) }, null);
        await pay.verifyOrganiserUpiPayment(b.id, { decision: "APPROVE", expectedAmountInr: b.totalInr }, OWNER);
        bookings.push(b);
      }
      const A = bookings[0]!;
      const commA = (await pool.query("SELECT * FROM promoter_commissions WHERE booking_id = $1", [A.id])).rows[0];
      assert.ok(commA, "fixture: organiser verification created a commission");
      const total = Number(commA.total_commission_inr);
      assert.equal(total, 100, "10% of ₹1000 net");
      const paid = A.totalInr;
      const orderRef = `ord_${code}`;
      await pool.query(
        `INSERT INTO payment_orders (id, booking_id, order_ref, provider, amount_inr, status) VALUES ($1,$2,$3,'DIRECT_UPI',$4,'PENDING')`,
        [`po_${code}`, A.id, orderRef, paid]
      );
      const ticketsBefore = await count("SELECT COUNT(*)::int AS cnt FROM tickets WHERE booking_id = $1", [A.id]);
      const promoterStats = async () => (await growth.listOrganiserPromoters(ORG_ID)).promoters.find((p) => p.id === promoter.id)!;

      // Pay out ₹100 so booking A's commission is PAID before any refund (clawback path).
      assert.equal((await promoterStats()).availableCommissionInr, 300);
      await growth.recordPromoterPayout({ organizationId: ORG_ID, promoterId: promoter.id, amountInr: 100, paymentRef: `PAY-${code}`, idempotencyKey: `idem-${code}` }, OWNER);
      assert.equal(String((await pool.query("SELECT status FROM promoter_commissions WHERE booking_id = $1", [A.id])).rows[0].status), "PAID");

      // ---- invalid signature / forged header
      const capturedBody = { id: `evt_cap_${code}`, event: "payment.captured", orderRef, providerPaymentId: `pay_${code}`, amountInr: paid, currency: "INR" };
      await assert.rejects(
        () => processRawPaymentWebhook({ provider: "DIRECT_UPI", rawBody: JSON.stringify(capturedBody), signatureHeader: "deadbeef" }),
        /Invalid webhook signature/
      );
      await assert.rejects(() => send(capturedBody, "evt_forged_header"), /does not match the signed payload/);
      assert.equal(await count("SELECT COUNT(*)::int AS cnt FROM webhook_events"), 0, "rejected deliveries persist nothing");

      // ---- 5 concurrent deliveries of the same capture
      const caps = await Promise.all(Array.from({ length: 5 }, () => send(capturedBody)));
      assert.equal(caps.filter((r) => r.status === "PROCESSED").length, 1);
      assert.equal(caps.filter((r) => r.status === "DUPLICATE_IGNORED").length, 4);
      assert.equal(await count("SELECT COUNT(*)::int AS cnt FROM tickets WHERE booking_id = $1", [A.id]), ticketsBefore, "no duplicate tickets");
      assert.equal(await count("SELECT COUNT(*)::int AS cnt FROM promoter_commissions WHERE booking_id = $1", [A.id]), 1, "no duplicate commission");

      // ---- replay of an id-less body under fresh unsigned headers
      const idless = { event: "payment.captured", orderRef, providerPaymentId: `pay2_${code}`, amountInr: paid, currency: "INR" };
      assert.equal((await send(idless, "hdr-1")).status, "PROCESSED");
      assert.equal((await send(idless, "hdr-2")).status, "DUPLICATE_IGNORED");
      assert.equal((await send(idless, "hdr-3")).status, "DUPLICATE_IGNORED");

      // ---- amount mismatch: rejected and NOT persisted, so a corrected retry can still process
      const badAmount = { id: `evt_bad_${code}`, event: "payment.captured", orderRef, amountInr: paid + 1, currency: "INR" };
      await assert.rejects(() => send(badAmount), /Amount mismatch/);
      assert.equal(await count("SELECT COUNT(*)::int AS cnt FROM webhook_events WHERE event_id = $1", [badAmount.id]), 0);

      // ---- partial refund 1 (30%) delivered 3x concurrently
      const r1 = Math.floor(paid * 0.3);
      const refund1 = { id: `evt_rf1_${code}`, event: "payment.refunded", orderRef, refundId: `rf_1_${code}`, refundAmountInr: r1 };
      const rf1 = await Promise.all([send(refund1), send(refund1), send(refund1)]);
      assert.equal(rf1.filter((r) => r.status === "PROCESSED").length, 1);
      const expect1 = Math.floor((total * r1) / paid);
      let c = (await pool.query("SELECT * FROM promoter_commissions WHERE booking_id = $1", [A.id])).rows[0];
      assert.equal(Number(c.reversed_commission_inr), expect1);
      assert.equal(String(c.status), "PAID", "partial reversal keeps the original commission row and status");
      assert.equal(Number(c.total_commission_inr), total, "original amount preserved");
      let order = (await pool.query("SELECT * FROM payment_orders WHERE order_ref = $1", [orderRef])).rows[0];
      assert.equal(Number(order.refunded_inr), r1);
      assert.notEqual(String(order.status), "REFUNDED");

      // Same refund re-sent by the provider under a NEW event id: no double count.
      assert.equal((await send({ ...refund1, id: `evt_rf1_resend_${code}` })).status, "DUPLICATE_IGNORED");
      order = (await pool.query("SELECT * FROM payment_orders WHERE order_ref = $1", [orderRef])).rows[0];
      assert.equal(Number(order.refunded_inr), r1);

      // Organiser and promoter reporting agree after the partial reversal of a PAID commission.
      let stats = await promoterStats();
      assert.equal(stats.reversedCommissionInr, expect1);
      assert.equal(stats.availableCommissionInr, 300 - expect1 - 100, "net(A) + B + C - paid, no double-counted clawback");

      // ---- reordered: a late "failed" after organiser verification is ignored
      assert.equal((await send({ id: `evt_fail_${code}`, event: "payment.failed", orderRef })).status, "IGNORED_STALE");
      order = (await pool.query("SELECT * FROM payment_orders WHERE order_ref = $1", [orderRef])).rows[0];
      assert.equal(String(order.status), "PENDING");

      // ---- partial refund 2 (30%), then an over-refund, then the remainder
      const r2 = Math.floor(paid * 0.3);
      assert.equal((await send({ id: `evt_rf2_${code}`, event: "payment.refunded", orderRef, refundId: `rf_2_${code}`, refundAmountInr: r2 })).status, "PROCESSED");
      const expect2 = Math.floor((total * (r1 + r2)) / paid);
      c = (await pool.query("SELECT * FROM promoter_commissions WHERE booking_id = $1", [A.id])).rows[0];
      assert.equal(Number(c.reversed_commission_inr), expect2);

      const remaining = paid - r1 - r2;
      assert.equal((await send({ id: `evt_rf_over_${code}`, event: "payment.refunded", orderRef, refundId: `rf_over_${code}`, refundAmountInr: remaining + 1 })).status, "IGNORED_STALE");
      c = (await pool.query("SELECT * FROM promoter_commissions WHERE booking_id = $1", [A.id])).rows[0];
      assert.equal(Number(c.reversed_commission_inr), expect2, "over-refund changes nothing");

      assert.equal((await send({ id: `evt_rf3_${code}`, event: "payment.refunded", orderRef, refundId: `rf_3_${code}`, refundAmountInr: remaining })).status, "PROCESSED");
      c = (await pool.query("SELECT * FROM promoter_commissions WHERE booking_id = $1", [A.id])).rows[0];
      assert.equal(String(c.status), "REVERSED");
      assert.equal(Number(c.reversed_commission_inr), total);
      order = (await pool.query("SELECT * FROM payment_orders WHERE order_ref = $1", [orderRef])).rows[0];
      assert.equal(String(order.status), "REFUNDED");
      assert.equal(Number(order.refunded_inr), paid);

      // Ledger: one reversal entry per applied refund, summing exactly to the commission.
      const led = await pool.query(
        "SELECT amount_inr FROM ledger_entries WHERE booking_id = $1 AND entry_type = 'PROMOTER_REVERSAL' ORDER BY created_at",
        [A.id]
      );
      assert.equal(led.rowCount, 3);
      assert.equal(led.rows.reduce((s, r) => s + Number(r.amount_inr), 0), total);
      assert.equal(await count("SELECT COUNT(*)::int AS cnt FROM promoter_commission_reversals WHERE booking_id = $1", [A.id]), 3);

      // ---- delayed / reordered after full refund
      assert.equal((await send({ ...capturedBody, id: `evt_cap_late_${code}` })).status, "IGNORED_STALE");
      assert.equal((await send({ id: `evt_rf_late_${code}`, event: "payment.refunded", orderRef, refundId: `rf_late_${code}` })).status, "IGNORED_STALE");
      // A later cancellation-style full reversal is a no-op on an already reversed commission.
      await growth.reverseCommissionForBookingTx(A.id, "Booking cancelled");
      assert.equal(await count("SELECT COUNT(*)::int AS cnt FROM ledger_entries WHERE booking_id = $1 AND entry_type = 'PROMOTER_REVERSAL'", [A.id]), 3);

      // Final balance: B + C net (200) - paid (100) = 100. The old formula reported 0.
      stats = await promoterStats();
      assert.equal(stats.availableCommissionInr, 100);
      assert.equal(stats.reversedCommissionInr, total);
      // Payout path uses the same balance.
      await assert.rejects(
        () => growth.recordPromoterPayout({ organizationId: ORG_ID, promoterId: promoter.id, amountInr: 101, paymentRef: `PAY2-${code}`, idempotencyKey: `idem2-${code}` }, OWNER),
        /exceeds available payable balance \(₹100\)/
      );

      // Unknown order: recorded once (replay-proof) and ignored.
      assert.equal((await send({ id: `evt_noorder_${code}`, event: "payment.captured", orderRef: "ord_missing" })).status, "IGNORED_NO_ORDER");
      assert.equal((await send({ id: `evt_noorder_${code}`, event: "payment.captured", orderRef: "ord_missing" })).status, "DUPLICATE_IGNORED");
      // No webhook event is left half-processed.
      assert.equal(await count("SELECT COUNT(*)::int AS cnt FROM webhook_events WHERE status = 'PROCESSING'"), 0);
    } finally {
      await resetPoolForTests();
      for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
      Object.assign(process.env, saved);
    }
  }
);
