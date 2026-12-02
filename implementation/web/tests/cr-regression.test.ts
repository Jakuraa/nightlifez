import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  createHostHandoffRedirect,
  HostHandoffError,
  redeemHostHandoffToken
} from "../src/lib/hostHandoffService.ts";
import {
  classifyHost,
  isTrustedMutationOrigin,
  sanitizeRelativePath,
  targetHostForSurface
} from "../src/lib/hostRouting.ts";
import {
  evaluateCommissionForBookingTx,
  recordPromoterPayout,
  upsertCampaign,
  upsertPromoter
} from "../src/lib/growthEngineService.ts";
import { getMemoryStore } from "../src/lib/memoryStore.ts";
import {
  computeUnsettledSettlementTotals,
  createSettlementBatch,
  getOrganizationFinanceSummary
} from "../src/lib/operationsStore.ts";
import {
  submitAttendeeUpiClaim,
  upsertOrganiserPaymentProfile,
  verifyOrganiserUpiPayment,
  createUpiClaimToken
} from "../src/lib/organiserPaymentService.ts";
import { getPool } from "../src/lib/db.ts";
import { requestOtpChallenge, verifyOtpChallenge } from "../src/lib/otpService.ts";
import {
  createDemoBooking,
  createRefundRequest,
  decideRefundRequest,
  listCitiesAndEvents,
  listLocationDirectory
} from "../src/lib/repository.ts";
import { isNonProductionEnvironment, isProductionRuntime } from "../src/lib/runtimeEnv.ts";
import { getSmsOtpProvider } from "../src/lib/smsProvider.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

test("CR-07: production detection fails closed on bare NODE_ENV=production and NIGHTLIFEZ_ENV=production without leaking synthetic OTP or QA directory", async () => {
  const prevVercel = process.env.VERCEL_ENV;
  const prevNlz = process.env.NIGHTLIFEZ_ENV;
  const prevNode = process.env.NODE_ENV;
  const prevAllow = process.env.NIGHTLIFEZ_ALLOW_NONPROD_MODE;
  const prevSms = process.env.NIGHTLIFEZ_SMS_PROVIDER;
  const prevSecret = process.env.NIGHTLIFEZ_SESSION_SECRET;
  const envMut = process.env as Record<string, string | undefined>;

  try {
    delete envMut.VERCEL_ENV;
    delete envMut.NIGHTLIFEZ_ENV;
    delete envMut.NIGHTLIFEZ_ALLOW_NONPROD_MODE;
    envMut.NODE_ENV = "production";
    envMut.NIGHTLIFEZ_SESSION_SECRET = "prod-regression-secret-with-32-bytes";
    delete envMut.NIGHTLIFEZ_SMS_PROVIDER;

    assert.equal(isProductionRuntime(), true, "Bare NODE_ENV=production must fail closed as Production");
    assert.equal(isNonProductionEnvironment(), false, "QA directory and non-prod helpers must be disabled in Production");
    assert.throws(() => getSmsOtpProvider(), /not configured/i);
    assert.throws(() => getPool(), /DATABASE_URL is required/i);

    // NIGHTLIFEZ_ENV=production also fails closed as Production
    envMut.NIGHTLIFEZ_ENV = "production";
    assert.equal(isProductionRuntime(), true);
    assert.equal(isNonProductionEnvironment(), false);

    // Explicit preview override permits non-prod QA
    envMut.VERCEL_ENV = "preview";
    assert.equal(isProductionRuntime(), false);
  } finally {
    if (prevVercel === undefined) delete envMut.VERCEL_ENV;
    else envMut.VERCEL_ENV = prevVercel;
    if (prevNlz === undefined) delete envMut.NIGHTLIFEZ_ENV;
    else envMut.NIGHTLIFEZ_ENV = prevNlz;
    if (prevNode === undefined) delete envMut.NODE_ENV;
    else envMut.NODE_ENV = prevNode;
    if (prevAllow === undefined) delete envMut.NIGHTLIFEZ_ALLOW_NONPROD_MODE;
    else envMut.NIGHTLIFEZ_ALLOW_NONPROD_MODE = prevAllow;
    if (prevSms === undefined) delete envMut.NIGHTLIFEZ_SMS_PROVIDER;
    else envMut.NIGHTLIFEZ_SMS_PROVIDER = prevSms;
    if (prevSecret === undefined) delete envMut.NIGHTLIFEZ_SESSION_SECRET;
    else envMut.NIGHTLIFEZ_SESSION_SECRET = prevSecret;
  }
});

test("CR-08 & CR-11: settlement batch prevents duplicate/double-counting and reconciles gross, fees, refunds, commissions, payouts, and available balance", async () => {
  const store = getMemoryStore();
  const orgId = "org-nightlifez-originals";
  const financeActor = { id: "usr-finance-ops", email: "finance@nightlifez.test", role: "finance_ops" };
  const ownerActor = { id: "usr-organiser-owner", email: "organiser@nightlifez.test", role: "organiser_owner" };

  // Snapshot and isolate ledger + settlements + commissions for deterministic accounting check
  const prevLedger = store.ledger.splice(0, store.ledger.length);
  const prevSettlements = store.settlements.splice(0, store.settlements.length);
  const prevComms = store.promoterCommissions.splice(0, store.promoterCommissions.length);
  const prevPayouts = store.promoterPayouts.splice(0, store.promoterPayouts.length);

  try {
    const camp = await upsertCampaign(
      {
        organizationId: orgId,
        name: `CR08 Camp ${Date.now()}`,
        eventIds: ["evt-solstice-2026"],
        attributionModel: "LAST_CLICK",
        attributionWindowDays: 14,
        status: "ACTIVE",
        startsAt: "2026-01-01T00:00:00.000Z",
        endsAt: "2028-12-31T00:00:00.000Z"
      },
      ownerActor
    );
    const code = `CR8${Date.now().toString().slice(-4)}`;
    const promoter = await upsertPromoter(
      {
        organizationId: orgId,
        eventId: "evt-solstice-2026",
        promoterType: "AFFILIATE",
        name: "CR08 Promoter",
        email: `cr08_${code}@promoter.test`,
        referralCode: code,
        commissionMode: "FLAT",
        commissionPercent: 0,
        commissionFlatInr: 200,
        holdDays: 0
      },
      ownerActor
    );

    await upsertOrganiserPaymentProfile(
      orgId,
      {
        upiEnabled: true,
        upiId: "cr08.pay@okicici",
        payeeDisplayName: "CR08 Originals",
        paymentInstructions: "Pay via UPI"
      },
      ownerActor
    );

    // Booking 1: Direct UPI verified (real paid -> ELIGIBLE commission ₹200)
    const b1 = await createDemoBooking({
      eventSlug: "solstice-soundwave-bengaluru-2026",
      attendeeName: "Buyer One",
      attendeeEmail: "b1@nightlifez.test",
      paymentChannel: "ORGANISER_UPI",
      referralCode: code,
      items: [{ tierId: "tier-solstice-ga", quantity: 1 }]
    });
    await submitAttendeeUpiClaim(
      b1.id,
      { claimedPaid: true, transactionRef: `UTRCR08A${Date.now()}`, claimToken: createUpiClaimToken(b1.id, b1.referenceCode) },
      null
    );
    await verifyOrganiserUpiPayment(b1.id, { decision: "APPROVE", expectedAmountInr: b1.totalInr }, ownerActor);

    // Pay promoter ₹200 (CR-06 memory parity: marks ELIGIBLE -> PAID and writes PROMOTER_PAYOUT without double-counting PROMOTER_COMMISSION)
    await recordPromoterPayout(
      {
        promoterId: promoter.id,
        organizationId: orgId,
        amountInr: 200,
        paymentRef: `UTRCR08_${code}`,
        idempotencyKey: `idem_cr08_${code}`
      },
      ownerActor
    );
    const paidComm = store.promoterCommissions.find((c) => c.bookingId === b1.id);
    assert.equal(paidComm?.status, "PAID", "CR-06 memory store must mark covered ELIGIBLE commission as PAID");

    // Booking 2: Direct UPI verified then refunded in full (commission reversed cleanly)
    const b2 = await createDemoBooking({
      eventSlug: "solstice-soundwave-bengaluru-2026",
      attendeeName: "Buyer Two",
      attendeeEmail: "b2@nightlifez.test",
      paymentChannel: "ORGANISER_UPI",
      referralCode: code,
      items: [{ tierId: "tier-solstice-ga", quantity: 1 }]
    });
    await submitAttendeeUpiClaim(
      b2.id,
      { claimedPaid: true, transactionRef: `UTRCR08B${Date.now()}`, claimToken: createUpiClaimToken(b2.id, b2.referenceCode) },
      null
    );
    await verifyOrganiserUpiPayment(b2.id, { decision: "APPROVE", expectedAmountInr: b2.totalInr }, ownerActor);
    const rfd = await createRefundRequest({ bookingId: b2.id, reason: "CR08 full refund test" }, null, {
      allowSupportOverride: true
    });
    await decideRefundRequest(rfd.id, { status: "APPROVED" }, financeActor);
    await decideRefundRequest(rfd.id, { status: "PROCESSED" }, financeActor);

    const summaryBefore = await getOrganizationFinanceSummary(orgId);
    const expectedGross = b1.totalInr + b2.totalInr;
    const expectedFees = b1.convenienceFeeInr + b1.gstInr + b2.convenienceFeeInr + b2.gstInr;
    const expectedRefunds = b2.totalInr;
    const expectedCommissionDebits = 200; // b1 (200) + b2 (200 - 200 reversed) = 200 (PROMOTER_PAYOUT not double-counted!)
    const expectedNet = Math.max(0, expectedGross - expectedFees - expectedRefunds - expectedCommissionDebits);

    assert.equal(summaryBefore.unsettledGrossInr, expectedGross);
    assert.equal(summaryBefore.unsettledFeesInr, expectedFees);
    assert.equal(summaryBefore.unsettledRefundsInr, expectedRefunds);
    assert.equal(summaryBefore.unsettledCommissionDebitsInr, expectedCommissionDebits);
    assert.equal(summaryBefore.currentAvailableBalanceInr, expectedNet);
    assert.equal(summaryBefore.previousPayoutsInr, 0);

    const period = `CR08 Cycle ${Date.now()}`;
    const batch1 = await createSettlementBatch({ organizationId: orgId, periodLabel: period }, financeActor);
    assert.equal(batch1.grossInr, expectedGross);
    assert.equal(batch1.feesInr, expectedFees);
    assert.equal(batch1.refundsInr, expectedRefunds);
    assert.equal(batch1.commissionDebitsInr, expectedCommissionDebits);
    assert.equal(batch1.netPayoutInr, expectedNet);
    assert.equal(batch1.previousPayoutsInr, 0);
    assert.equal(batch1.availableBalanceInr, 0);

    // Duplicate period must be rejected
    await assert.rejects(
      () => createSettlementBatch({ organizationId: orgId, periodLabel: period.toLowerCase() }, financeActor),
      /already exists/i
    );

    // Subsequent cycle with no new unsettled entries must fail (no double-counting!)
    await assert.rejects(
      () => createSettlementBatch({ organizationId: orgId, periodLabel: `${period} Retry` }, financeActor),
      /no unsettled balance/i
    );

    const summaryAfter = await getOrganizationFinanceSummary(orgId);
    assert.equal(summaryAfter.previousPayoutsInr, expectedNet);
    assert.equal(summaryAfter.currentAvailableBalanceInr, 0);

    // New sale after settlement 1 reconciles only new unsettled funds and preserves previousPayoutsInr
    const b3 = await createDemoBooking({
      eventSlug: "solstice-soundwave-bengaluru-2026",
      attendeeName: "Buyer Three",
      attendeeEmail: "b3@nightlifez.test",
      paymentChannel: "DEMO_SANDBOX",
      items: [{ tierId: "tier-solstice-ga", quantity: 1 }]
    });
    const summaryCycle2 = await getOrganizationFinanceSummary(orgId);
    assert.equal(summaryCycle2.unsettledGrossInr, b3.totalInr);
    assert.equal(summaryCycle2.previousPayoutsInr, expectedNet);
    assert.equal(summaryCycle2.currentAvailableBalanceInr, b3.subtotalInr - b3.discountInr);

    const batch2 = await createSettlementBatch({ organizationId: orgId, periodLabel: `${period} Next` }, financeActor);
    assert.equal(batch2.previousPayoutsInr, expectedNet);
    assert.equal(batch2.netPayoutInr, b3.subtotalInr - b3.discountInr);
    void camp;
    void evaluateCommissionForBookingTx;
    void computeUnsettledSettlementTotals;
  } finally {
    store.ledger.splice(0, store.ledger.length, ...prevLedger);
    store.settlements.splice(0, store.settlements.length, ...prevSettlements);
    store.promoterCommissions.splice(0, store.promoterCommissions.length, ...prevComms);
    store.promoterPayouts.splice(0, store.promoterPayouts.length, ...prevPayouts);
  }
});

test("CR-09: host routing, origin protection, and single-use cross-host SSO handoff token security", async () => {
  assert.equal(classifyHost("nightlifez.com"), "public");
  assert.equal(classifyHost("admin.nightlifez.com"), "admin");
  assert.equal(classifyHost("partner.nightlifez.com"), "partner");
  assert.equal(classifyHost("admin.localhost:3100"), "admin");
  assert.equal(classifyHost("partner.localhost:3100"), "partner");
  assert.equal(classifyHost("127.0.0.1:3100"), "preview");

  assert.equal(targetHostForSurface("admin", "localhost:3100"), "admin.localhost:3100");
  assert.equal(targetHostForSurface("partner", "nightlifez.com"), "partner.nightlifez.com");
  assert.equal(sanitizeRelativePath("//evil.com/phish", "/"), "/");
  assert.equal(sanitizeRelativePath("/admin?tab=finance", "/"), "/admin?tab=finance");

  const untrustedReq = new Request("https://admin.nightlifez.com/api/admin/roles", {
    method: "POST",
    headers: { host: "admin.nightlifez.com", origin: "https://evil.example" }
  });
  assert.equal(isTrustedMutationOrigin(untrustedReq), false);

  // Attendee cannot request an admin or partner handoff token
  const attOtp = await requestOtpChallenge({ phone: "+919876500001", countryCode: "+91" }, "10.8.0.1");
  const attSess = await verifyOtpChallenge({ challengeId: attOtp.challengeId, code: attOtp.previewSyntheticOtp! });
  assert.throws(
    () =>
      createHostHandoffRedirect({
        session: attSess,
        targetSurface: "admin",
        targetPath: "/admin",
        requestHostHeader: "localhost:3100",
        protocol: "http:"
      }),
    (err: unknown) => err instanceof HostHandoffError && err.status === 403
  );

  // Super Admin can mint a single-use handoff token to admin.localhost and replay is rejected
  const admOtp = await requestOtpChallenge({ phone: "+919876500002", countryCode: "+91" }, "10.8.0.2");
  const admSess = await verifyOtpChallenge({ challengeId: admOtp.challengeId, code: admOtp.previewSyntheticOtp! });
  const handoffJson = createHostHandoffRedirect({
    session: admSess,
    targetSurface: "admin",
    targetPath: "/admin",
    requestHostHeader: "localhost:3100",
    protocol: "http:"
  });
  assert.ok(handoffJson.redirectUrl.startsWith("http://admin.localhost:3100/api/auth/host-handoff?token="));
  const token = new URL(handoffJson.redirectUrl).searchParams.get("token")!;

  // Wrong surface host rejects token
  await assert.rejects(
    () => redeemHostHandoffToken({ token, requestHostHeader: "partner.localhost:3100" }),
    (err: unknown) => err instanceof HostHandoffError && err.status === 403
  );

  // First redemption on admin.localhost succeeds
  const firstUse = await redeemHostHandoffToken({ token, requestHostHeader: "admin.localhost:3100" });
  assert.equal(firstUse.destinationPath, "/admin");
  assert.ok(firstUse.sessionToken.length >= 32);

  // Second redemption (replay) is rejected
  await assert.rejects(
    () => redeemHostHandoffToken({ token, requestHostHeader: "admin.localhost:3100" }),
    (err: unknown) => err instanceof HostHandoffError && err.status === 401
  );
});

test("CR-10: all Playwright E2E scripts are OS-portable without hardcoded macOS Chrome executablePath", () => {
  const e2eFiles = fs
    .readdirSync(__dirname)
    .filter((f) => f.startsWith("e2e-") && f.endsWith(".mjs") && f !== "e2e-browser.mjs");
  assert.ok(e2eFiles.length >= 6);
  for (const file of e2eFiles) {
    const src = fs.readFileSync(path.join(__dirname, file), "utf8");
    assert.equal(
      src.includes("/Applications/Google Chrome.app"),
      false,
      `${file} still hardcodes macOS Google Chrome executablePath`
    );
    assert.ok(src.includes("launchPortableChromium"), `${file} must use launchPortableChromium`);
  }
});

test("Location Directory API repository preserves event discovery when selecting a neighbourhood locality", async () => {
  const dir = await listLocationDirectory({ q: "Indiranagar", countryCode: "IN" });
  assert.ok(dir.items.some((i) => i.slug === "indiranagar-bengaluru"));

  const [blrEvents, indEvents] = await Promise.all([
    listCitiesAndEvents({ city: "bengaluru" }, { includeNonPublished: true }),
    listCitiesAndEvents({ city: "indiranagar-bengaluru" }, { includeNonPublished: true })
  ]);
  assert.ok(blrEvents.events.length > 0);
  assert.equal(indEvents.events.length, blrEvents.events.length);
  assert.equal(indEvents.events[0]?.id, blrEvents.events[0]?.id);
});
