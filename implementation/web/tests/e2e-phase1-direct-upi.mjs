/**
 * Phase 1 Direct Organiser UPI — end-to-end, buyer to organiser, in a real browser.
 *
 *   E2E_BASE_URL=http://127.0.0.1:3100 node tests/e2e-phase1-direct-upi.mjs
 *
 * Optional: E2E_SCREENSHOT_DIR (default: <os tmp>/nlz-phase1-e2e),
 *           E2E_VERCEL_BYPASS (Vercel deployment-protection bypass secret for Preview URLs), or
 *           E2E_VERCEL_SHARE_URL (a temporary Vercel share link for the Preview; sets the access cookie).
 *
 * Teardown restores the organiser's original payment profile and archives the pass plan it
 * created, even on failure. The trip it creates stays (trips have no unpublish action).
 *
 * Covers: organiser UPI onboarding; event-ticket buyer on desktop (large QR decoded
 * and checked) and mobile (copy-first, clipboard verified); Exclusive Access pass
 * buyer; trip buyer; no upi:// links anywhere; UTR submission never confirms;
 * organiser inbox search/filter, confirmation-gated approval, rejection with reason;
 * tickets / pass / seat activated exactly once; replay idempotent; permission
 * boundaries (unauthenticated, attendee, venue staff).
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import jsQR from "jsqr";
import { PNG } from "pngjs";
import { launchPortableChromium } from "./e2e-browser.mjs";

const BASE_URL = (process.env.E2E_BASE_URL || "http://127.0.0.1:3100").replace(/\/$/, "");
const SHOTS = process.env.E2E_SCREENSHOT_DIR || path.join(os.tmpdir(), "nlz-phase1-e2e");
const BYPASS = process.env.E2E_VERCEL_BYPASS?.trim();
const SHARE_URL = process.env.E2E_VERCEL_SHARE_URL?.trim(); // e.g. https://<preview>/?_vercel_share=…
const EVENT_SLUG = process.env.E2E_EVENT_SLUG || "solstice-soundwave-bengaluru-2026";
const ORG_ID = "org-nightlifez-originals";
const RUN = Date.now().toString(36).toUpperCase();
const UPI_ID = "nightlifez.phase1@okicici";
const PAYEE = "Nightlifez Originals";
fs.mkdirSync(SHOTS, { recursive: true });

const IPHONE_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
// Synthetic OTPs are exposed only for seeded QA phones (non-production), so buyers use them.
const BUYER_DESKTOP = "+919876500001"; // attendee
const BUYER_MOBILE = "+919876500012"; // promoter partner (no payment permissions)
const BUYER_PASS = "+919876500003"; // support agent (no organiser payment permissions)
const ANDROID_UA =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36";

const evidence = [];
const openPages = [];
const log = (msg) => {
  evidence.push(msg);
  console.log(`  ✓ ${msg}`);
};

async function newContext(browser, opts = {}) {
  const extraHTTPHeaders = BYPASS ? { "x-vercel-protection-bypass": BYPASS, "x-vercel-set-bypass-cookie": "true" } : undefined;
  const ctx = await browser.newContext({ ...opts, extraHTTPHeaders });
  ctx.setDefaultNavigationTimeout(60000); // remote Previews can cold-start serverless functions
  await ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: new URL(BASE_URL).origin });
  ctx.on("page", (p) => openPages.push(p));
  if (SHARE_URL) {
    // Vercel-protected Preview: opening the share link sets the deployment-access cookie for this context.
    const p = await ctx.newPage();
    await p.goto(SHARE_URL, { waitUntil: "domcontentloaded" });
    await p.close();
  }
  return ctx;
}

// Wait for the network to go quiet, but don't hang on hosts whose injected scripts
// (e.g. the Vercel Preview toolbar) keep long-lived connections open.
async function settle(page) {
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
}

async function shot(page, name) {
  const file = path.join(SHOTS, `${name}.png`);
  await page.screenshot({ path: file, fullPage: true });
  console.log(`    📸 ${file}`);
}

async function loginWithPhoneOtp(page, phone) {
  await page.goto(`${BASE_URL}/account`, { waitUntil: "load" }); await settle(page);
  await page.locator("#nlz-phone-input").fill(phone);
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  const otp = await page.getByTestId("preview-synthetic-otp").innerText();
  await page.locator("#nlz-otp-input").fill(otp.trim());
  await page.getByRole("button", { name: "Verify & Continue", exact: true }).click();
  await page.getByText(/Sign Out/i).waitFor({ timeout: 15000 });
}

async function assertNoUpiIntentLinks(page, where) {
  const n = await page.locator('a[href^="upi:"], a[href^="tez:"], a[href^="phonepe:"], a[href^="paytmmp:"], a[href*="upi/pay"]').count();
  assert.equal(n, 0, `${where}: buyer UI must not contain UPI intent / app deep links`);
}

async function decodeQrImg(locator) {
  const src = await locator.getAttribute("src");
  assert.ok(src?.startsWith("data:image/png;base64,"), "QR must be a PNG data URL");
  const png = PNG.sync.read(Buffer.from(src.replace(/^data:image\/png;base64,/, ""), "base64"));
  const decoded = jsQR(new Uint8ClampedArray(png.data), png.width, png.height);
  assert.ok(decoded, "QR must decode");
  return { payload: decoded.data, params: Object.fromEntries(new URL(decoded.data.replace("upi://pay", "https://x/pay")).searchParams) };
}

/** Event checkout up to the Direct UPI panel. Returns { referenceCode, bookingId? }. */
async function bookEventToPanel(page, { name, email, phone }) {
  await page.goto(`${BASE_URL}/events/${EVENT_SLUG}/book`, { waitUntil: "load" }); await settle(page);
  await page.getByRole("button", { name: "1", exact: true }).click();
  await page.getByRole("button", { name: "Proceed", exact: true }).click();
  await page.getByPlaceholder("Asha Rao").fill(name);
  await page.getByPlaceholder("asha@example.com").fill(email);
  const method = page.getByLabel(/Payment Method/i);
  if (await method.count()) await method.selectOption("ORGANISER_UPI");
  await page.getByTestId("booking-submit-btn").click();
  const otpPhone = page.getByTestId("checkout-otp-phone-input");
  if (await otpPhone.isVisible().catch(() => false)) {
    await otpPhone.fill(phone);
    await page.getByTestId("checkout-otp-send-btn").click();
    await page.getByTestId("checkout-otp-synthetic-otp").click();
    await page.getByTestId("checkout-otp-verify-btn").click();
  }
  await page.getByTestId("upi-payment-panel").waitFor({ timeout: 15000 });
  const heading = await page.locator("h2", { hasText: "Reference:" }).textContent();
  const referenceCode = heading.replace("Reference:", "").trim();
  assert.match(referenceCode, /^[A-Z0-9-]{4,}$/);
  return { referenceCode };
}

async function submitUtr(page, prefix, utr) {
  await page.getByTestId(`${prefix}-utr-input`).fill(utr);
  await page.getByTestId(`${prefix}-submit-utr-btn`).click();
  await page.getByTestId(`${prefix}-submit-message`).waitFor({ timeout: 15000 });
  await page.locator(`[data-testid="${prefix}-payment-panel"][data-payment-status="AWAITING_ORGANISER_VERIFICATION"]`).waitFor({ timeout: 15000 });
}

async function decide(page, body) {
  const res = await page.request.post(`${BASE_URL}/api/organiser/payment-inbox/decision`, { data: body });
  return { status: res.status(), json: await res.json().catch(() => ({})) };
}

async function openInbox(page) {
  await page.goto(`${BASE_URL}/organiser`, { waitUntil: "load" }); await settle(page);
  await page.getByRole("button", { name: /^payments$/i }).first().click();
  await page.getByTestId("payment-inbox").waitFor({ timeout: 15000 });
}

async function findInboxRow(page, query, ref) {
  await page.getByTestId("inbox-status-filter").selectOption("");
  await page.getByTestId("inbox-search").fill(query);
  // Search is debounced: wait until the list shows exactly the matching claim.
  await page.waitForFunction(
    (r) => {
      const rows = [...document.querySelectorAll('[data-testid="inbox-row"]')];
      return rows.length === 1 && rows[0].getAttribute("data-ref") === r;
    },
    ref,
    { timeout: 15000 }
  );
  return page.locator(`[data-testid="inbox-row"][data-ref="${ref}"]`);
}

async function approveViaDialog(page, row, { screenshot } = {}) {
  await row.getByTestId("inbox-open").click();
  const dialog = page.getByTestId("payment-dialog");
  await dialog.waitFor();
  const approveBtn = dialog.getByTestId("dialog-approve");
  assert.equal(await approveBtn.isDisabled(), true, "approval is disabled until the organiser confirms the bank credit");
  if (screenshot) await shot(page, screenshot);
  await dialog.getByTestId("dialog-bank-confirm").check();
  assert.equal(await approveBtn.isDisabled(), false);
  await approveBtn.click();
  await dialog.waitFor({ state: "detached", timeout: 15000 });
}

async function main() {
  const browser = await launchPortableChromium();
  const utrs = { evtDesktop: `${RUN}D1`.padEnd(12, "7"), evtMobile: `${RUN}M2`.padEnd(12, "8"), pass: `${RUN}P3`.padEnd(12, "5"), trip: `${RUN}T4`.padEnd(12, "6") };
  // Teardown state: the organiser's original payment profile and the plan this run creates,
  // so a shared Preview database is left as it was found (restored even on failure).
  let org = null;
  let originalProfile = null;
  let createdPlanId = null;
  try {
    // ── 1. Organiser onboarding: configure Direct UPI ───────────────────────────
    const orgCtx = await newContext(browser, { viewport: { width: 1366, height: 900 } });
    org = await orgCtx.newPage();
    await loginWithPhoneOtp(org, "9876500005");
    const profRes = await org.request.get(`${BASE_URL}/api/organiser/organizations/${ORG_ID}/payment-profile`);
    assert.equal(profRes.status(), 200, await profRes.text());
    originalProfile = (await profRes.json()).profile ?? { upiEnabled: false };
    await openInbox(org);
    await org.getByLabel(/Enable Direct UPI Payments at Checkout/i).check();
    await org.getByLabel(/UPI ID \(VPA\)/i).fill(UPI_ID);
    await org.getByLabel(/Payee Display Name/i).fill(PAYEE);
    await org.getByLabel(/Payment Instructions for Attendees/i).fill("Add your booking reference in the UPI note.");
    await org.getByRole("button", { name: /Save Payment Settings/i }).click();
    await org.getByText(/Direct UPI settings saved/i).waitFor({ timeout: 15000 });
    log("organiser saved personal UPI ID + payee name (onboarding)");

    // Products for the other modules (server-priced).
    const planRes = await org.request.post(`${BASE_URL}/api/organiser/exclusive-access`, {
      data: {
        organizationId: ORG_ID,
        name: `Phase1 Circle ${RUN}`,
        description: "Phase 1 Direct UPI e2e circle",
        priceInr: 1499,
        durationDays: 30,
        perks: ["Priority entry"],
        privateInviteUrl: "https://chat.whatsapp.com/phase1-e2e",
        status: "PUBLISHED"
      }
    });
    assert.equal(planRes.status(), 201, await planRes.text());
    const plan = (await planRes.json()).plan;
    createdPlanId = plan.id;
    const tripRes = await org.request.post(`${BASE_URL}/api/organiser/trips`, {
      data: {
        organizationId: ORG_ID,
        title: `Phase1 Hampi ${RUN}`,
        destination: "Hampi",
        citySlug: "bengaluru",
        departureLabel: "Fri 9 PM",
        returnLabel: "Sun 8 PM",
        priceInr: 6000,
        advanceInr: 2000,
        totalSeats: 10,
        pickupPoints: [{ id: "pk_e2e", label: "Majestic", timeLabel: "9 PM", address: "Majestic" }],
        summary: "Phase 1 Direct UPI e2e trip"
      }
    });
    assert.equal(tripRes.status(), 201, await tripRes.text());
    const trip = (await tripRes.json()).trip;
    log(`created pass "${plan.name}" (₹1,499) and trip "${trip.title}" (advance ₹2,000)`);

    // ── 2. Event tickets — desktop buyer ────────────────────────────────────────
    const deskCtx = await newContext(browser, { viewport: { width: 1366, height: 900 } });
    const desk = await deskCtx.newPage();
    const evtD = await bookEventToPanel(desk, { name: "Desktop Buyer", email: `desk.${RUN}@nightlifez.test`, phone: BUYER_DESKTOP });
    await desk.getByTestId("upi-desktop-layout").waitFor();
    assert.equal(await desk.getByTestId("upi-mobile-layout").isVisible(), false, "desktop hides the mobile copy-first layout");
    const amountText = (await desk.getByTestId("upi-amount-text").innerText()).trim();
    const vpa = (await desk.getByTestId("upi-vpa-display").innerText()).trim();
    const payee = (await desk.getByTestId("upi-payee-display").innerText()).trim();
    const ref = (await desk.getByTestId("upi-ref-display").innerText()).trim();
    assert.equal(vpa, UPI_ID);
    assert.equal(payee, PAYEE);
    assert.equal(ref, evtD.referenceCode);
    const qrImg = desk.getByTestId("upi-qr-img");
    await qrImg.waitFor();
    const box = await qrImg.boundingBox();
    assert.ok(box && box.width >= 240, `desktop QR should be large (got ${box?.width}px)`);
    const qr = await decodeQrImg(qrImg);
    assert.equal(qr.params.pa, UPI_ID, "QR beneficiary");
    assert.equal(qr.params.pn, PAYEE, "QR payee name");
    assert.equal(`₹${Number(qr.params.am).toLocaleString("en-IN", { minimumFractionDigits: 2 })}`, amountText, "QR amount equals displayed exact amount");
    assert.equal(qr.params.cu, "INR");
    assert.equal("tr" in qr.params, false);
    await assertNoUpiIntentLinks(desk, "event desktop");
    assert.match(await desk.getByTestId("upi-desktop-manual-fallback").innerText(), /Pay to UPI ID/, "desktop keeps a manual fallback for buyers who cannot scan");
    assert.equal(await desk.getByText(/Issued Digital QR Passes/i).count(), 0, "no tickets before payment");
    await shot(desk, "01-buyer-event-desktop-pending");
    log(`desktop event checkout ${evtD.referenceCode}: large QR decodes to pa=${qr.params.pa} pn="${qr.params.pn}" am=${qr.params.am}; no intent links`);

    await desk.getByTestId("upi-copy-vpa-btn").click();
    assert.equal(await desk.evaluate(() => navigator.clipboard.readText()), UPI_ID);
    await desk.getByTestId("upi-copy-amount-btn").click();
    assert.equal(await desk.evaluate(() => navigator.clipboard.readText()), qr.params.am);
    await desk.getByTestId("upi-copy-ref-btn").click();
    assert.equal(await desk.evaluate(() => navigator.clipboard.readText()), evtD.referenceCode);
    log("desktop copy controls put the exact UPI ID, amount and reference on the clipboard");

    await desk.getByTestId("upi-utr-input").fill("12");
    await desk.getByTestId("upi-submit-utr-btn").click();
    await desk.getByTestId("upi-utr-error").waitFor();
    await submitUtr(desk, "upi", utrs.evtDesktop);
    assert.equal(await desk.getByText(/Issued Digital QR Passes/i).count(), 0, "UTR submission must not issue tickets");
    const pendingBookings = await (await desk.request.get(`${BASE_URL}/api/bookings`)).json();
    const pendingD = pendingBookings.bookings.find((b) => b.referenceCode === evtD.referenceCode);
    assert.equal(pendingD.status, "AWAITING_PAYMENT_VERIFICATION");
    assert.equal(pendingD.tickets?.length ?? 0, 0);
    await shot(desk, "02-buyer-event-desktop-utr-submitted");
    log("invalid UTR refused client-side; valid UTR submitted → AWAITING_ORGANISER_VERIFICATION with 0 tickets");

    // ── 3. Event tickets — mobile buyer (copy-first) ────────────────────────────
    const mobCtx = await newContext(browser, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: IPHONE_UA, deviceScaleFactor: 2 });
    const mob = await mobCtx.newPage();
    const evtM = await bookEventToPanel(mob, { name: "Mobile Buyer", email: `mob.${RUN}@nightlifez.test`, phone: BUYER_MOBILE });
    await mob.getByTestId("upi-mobile-layout").waitFor();
    assert.equal(await mob.getByTestId("upi-desktop-layout").isVisible(), false, "mobile hides the desktop QR layout");
    const primary = mob.getByTestId("upi-primary-copy-btn");
    assert.equal((await primary.innerText()).trim(), "Copy UPI ID & Amount");
    const steps = await mob.getByTestId("upi-mobile-steps").locator("li").allInnerTexts();
    assert.equal(steps.length, 8);
    assert.match(steps[1], /Pay to UPI ID/);
    await assertNoUpiIntentLinks(mob, "event mobile");
    const overflow = await mob.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    assert.equal(overflow, false, "mobile checkout must not overflow horizontally");
    const vpaEl = mob.getByTestId("upi-vpa-display");
    assert.equal((await vpaEl.innerText()).trim(), UPI_ID, "full UPI ID shown on mobile");
    assert.equal(await vpaEl.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), true, "UPI ID must not be visually truncated");
    await shot(mob, "03-buyer-event-mobile-copy-first");
    await primary.click();
    assert.equal(await mob.evaluate(() => navigator.clipboard.readText()), UPI_ID, "first tap copies the UPI ID");
    await primary.click();
    const mobAmount = await mob.evaluate(() => navigator.clipboard.readText());
    assert.match(mobAmount, /^\d+\.\d{2}$/, "second tap copies the exact amount");
    assert.match(await mob.getByTestId("upi-live-region").innerText(), /Amount .* copied/);
    await mob.getByTestId("upi-mobile-qr-toggle").click();
    await mob.getByTestId("upi-save-qr-link").waitFor();
    const mobQr = await decodeQrImg(mob.getByTestId("upi-mobile-qr-img"));
    assert.equal(mobQr.params.am, mobAmount);
    assert.match(await mob.getByTestId("upi-mobile-qr-note").innerText(), /different phone/, "mobile QR says it needs a second device");
    await shot(mob, "04-buyer-event-mobile-qr-expanded");
    // Landscape phone (wider than the 768px md breakpoint) must keep manual "Pay to UPI ID",
    // never the desktop "scan the QR on this screen" layout.
    await mob.setViewportSize({ width: 844, height: 390 });
    await mob.getByTestId("upi-mobile-layout").waitFor();
    assert.equal(await mob.getByTestId("upi-desktop-layout").isVisible(), false, "landscape phone must not get the scan-this-screen layout");
    assert.equal(await mob.getByTestId("upi-mobile-steps").isVisible(), true, "landscape phone keeps the Pay-to-UPI-ID steps");
    await shot(mob, "04b-buyer-event-mobile-landscape");
    await mob.setViewportSize({ width: 390, height: 844 });
    log("landscape phone (844px) keeps the manual Pay-to-UPI-ID layout; QR note says it needs another phone");
    await submitUtr(mob, "upi", utrs.evtMobile);
    log(`mobile event checkout ${evtM.referenceCode}: primary button copies UPI ID then ${mobAmount}; optional save-able QR matches; UTR submitted`);

    // ── 4. Exclusive Access pass — Android buyer ────────────────────────────────
    const passCtx = await newContext(browser, { viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true, userAgent: ANDROID_UA });
    const passPage = await passCtx.newPage();
    await passPage.goto(`${BASE_URL}/exclusive-access`, { waitUntil: "load" }); await settle(passPage);
    await passPage.getByTestId(`join-plan-${plan.id}`).click();
    await passPage.getByTestId("exclusive-otp-phone-input").fill(BUYER_PASS);
    await passPage.getByTestId("exclusive-otp-send-btn").click();
    await passPage.getByTestId("exclusive-otp-synthetic-otp").click();
    await passPage.getByTestId("exclusive-otp-verify-btn").click();
    await passPage.getByTestId("exclusive-upi-payment-panel").waitFor({ timeout: 15000 });
    assert.equal((await passPage.getByTestId("exclusive-upi-amount-text").innerText()).trim(), "₹1,499.00");
    assert.equal((await passPage.getByTestId("exclusive-upi-vpa-display").innerText()).trim(), UPI_ID);
    const passRef = (await passPage.getByTestId("exclusive-upi-ref-display").innerText()).trim();
    await assertNoUpiIntentLinks(passPage, "exclusive access");
    await shot(passPage, "05-buyer-pass-mobile-pending");
    await submitUtr(passPage, "exclusive-upi", utrs.pass);
    log(`Exclusive Access pass ${passRef}: ₹1,499.00 to ${UPI_ID}; UTR submitted; links still locked`);

    // ── 5. Trip advance — desktop buyer ─────────────────────────────────────────
    const tripCtx = await newContext(browser, { viewport: { width: 1280, height: 900 } });
    const tripPage = await tripCtx.newPage();
    await tripPage.goto(`${BASE_URL}/trips`, { waitUntil: "load" }); await settle(tripPage);
    const card = tripPage.locator("div.rounded-2xl", { hasText: trip.title }).last();
    await card.getByRole("button", { name: "Book Seat" }).click();
    await tripPage.getByPlaceholder("Full Name").fill("Trip Buyer");
    await tripPage.getByPlaceholder("Email").fill(`trip.${RUN}@nightlifez.test`);
    await tripPage.getByPlaceholder("Phone (+91...)").fill("+919812300104");
    await tripPage.getByRole("button", { name: /Request Seat & Pay Advance/ }).click();
    await tripPage.getByTestId("trip-upi-payment-panel").waitFor({ timeout: 15000 });
    assert.equal((await tripPage.getByTestId("trip-upi-amount-text").innerText()).trim(), "₹2,000.00");
    const tripRef = (await tripPage.getByTestId("trip-upi-ref-display").innerText()).trim();
    const tripQr = await decodeQrImg(tripPage.getByTestId("trip-upi-qr-img"));
    assert.equal(tripQr.params.am, "2000.00");
    await assertNoUpiIntentLinks(tripPage, "trips");
    // The claim endpoint refuses a caller who holds neither the claim token nor the phone.
    const forged = await tripPage.request.fetch(`${BASE_URL}/api/trips/${trip.slug}/book`, {
      method: "PATCH",
      data: { referenceCode: tripRef, upiTxRef: "FORGED123456" }
    });
    assert.equal(forged.status(), 403, "trip claim without ownership proof must be forbidden");
    await submitUtr(tripPage, "trip-upi", utrs.trip);
    await shot(tripPage, "06-buyer-trip-desktop-submitted");
    log(`trip ${tripRef}: advance ₹2,000.00; forged claim → 403; owner UTR submitted`);

    // Duplicate UTR across modules is refused server-side.
    const dupPass = await passPage.request.fetch(`${BASE_URL}/api/exclusive-access`, {
      method: "PATCH",
      data: { referenceCode: passRef, upiTxRef: utrs.evtDesktop }
    });
    assert.ok(dupPass.status() >= 400 && /Duplicate UTR/.test(await dupPass.text()), "an event UTR cannot be reused on a pass");
    log("UTR already used on an event ticket is refused on an Exclusive Access pass (cross-module duplicate)");

    // ── 6. Permission boundaries ────────────────────────────────────────────────
    const anon = await newContext(browser); // no NIGHTLIFEZ session; deployment access only
    const anonInbox = await anon.request.get(`${BASE_URL}/api/organiser/payment-inbox?organizationId=${ORG_ID}`);
    assert.equal(anonInbox.status(), 401);
    // Must be the app's own 401 (JSON), not a hosting-level protection wall.
    assert.match(anonInbox.headers()["content-type"] ?? "", /application\/json/, "401 must come from the NIGHTLIFEZ API");
    const anonDecide = await anon.request.post(`${BASE_URL}/api/organiser/payment-inbox/decision`, { data: { kind: "EVENT_TICKET", id: "x", decision: "APPROVE" } });
    assert.ok([401, 404].includes(anonDecide.status()));
    await anon.close();
    const buyerInbox = await desk.request.get(`${BASE_URL}/api/organiser/payment-inbox?organizationId=${ORG_ID}`);
    assert.equal(buyerInbox.status(), 403, "an attendee cannot read the organiser inbox");
    const staffCtx = await newContext(browser);
    const staff = await staffCtx.newPage();
    await loginWithPhoneOtp(staff, "9876500006");
    const staffInbox = await staff.request.get(`${BASE_URL}/api/organiser/payment-inbox?organizationId=${ORG_ID}`);
    assert.equal(staffInbox.status(), 403, "venue staff lack org:payments:manage");
    log("inbox: anonymous → 401, attendee → 403, venue manager → 403");

    // ── 7. Organiser inbox: find, confirm, verify ───────────────────────────────
    await openInbox(org);
    await org.getByTestId("inbox-summary").waitFor();
    await shot(org, "07-organiser-inbox-awaiting");
    const awaitingCount = Number(await org.getByTestId("inbox-awaiting-count").innerText());
    assert.ok(awaitingCount >= 4, `expected ≥4 claims awaiting verification, got ${awaitingCount}`);

    const inboxJson = await (await org.request.get(`${BASE_URL}/api/organiser/payment-inbox?organizationId=${ORG_ID}&q=${utrs.evtDesktop}`)).json();
    const evtItem = inboxJson.items[0];
    assert.equal(evtItem.referenceCode, evtD.referenceCode);
    assert.equal(evtItem.kind, "EVENT_TICKET");

    // Staff cannot decide even with a valid payload.
    const staffDecide = await decide(staff, { kind: "EVENT_TICKET", id: evtItem.id, decision: "APPROVE", bankCreditConfirmed: true, expectedAmountInr: evtItem.amountInr, expectedReferenceCode: evtItem.referenceCode, expectedUtr: evtItem.utr });
    assert.equal(staffDecide.status, 403);
    await staffCtx.close();
    // Server guards: no bank confirmation / wrong amount / wrong reference.
    assert.equal((await decide(org, { kind: "EVENT_TICKET", id: evtItem.id, decision: "APPROVE", expectedAmountInr: evtItem.amountInr, expectedReferenceCode: evtItem.referenceCode })).status, 400);
    assert.equal((await decide(org, { kind: "EVENT_TICKET", id: evtItem.id, decision: "APPROVE", bankCreditConfirmed: true, expectedAmountInr: evtItem.amountInr + 1, expectedReferenceCode: evtItem.referenceCode, expectedUtr: evtItem.utr })).status, 409);
    assert.equal((await decide(org, { kind: "EVENT_TICKET", id: evtItem.id, decision: "APPROVE", bankCreditConfirmed: true, expectedAmountInr: evtItem.amountInr, expectedReferenceCode: "NLZ-WRONGREF", expectedUtr: evtItem.utr })).status, 409);
    log("decision API: venue staff → 403; missing bank confirmation → 400; wrong amount / wrong reference → 409");

    const evtRow = await findInboxRow(org, utrs.evtDesktop, evtD.referenceCode);
    assert.equal(await org.getByTestId("inbox-row").count(), 1, "UTR search narrows to one claim");
    await approveViaDialog(org, evtRow, { screenshot: "08-organiser-approve-confirmation" });
    await org.getByText(new RegExp(`Verified .* for ${evtD.referenceCode}`)).waitFor({ timeout: 15000 });
    log(`organiser searched UTR ${utrs.evtDesktop}, ticked "money reached my bank", verified ${evtD.referenceCode}`);

    const afterApprove = (await (await desk.request.get(`${BASE_URL}/api/bookings`)).json()).bookings.find((b) => b.referenceCode === evtD.referenceCode);
    assert.equal(afterApprove.status, "CONFIRMED");
    const ticketCount = afterApprove.tickets.length;
    assert.equal(ticketCount, 1);
    const replay = await decide(org, { kind: "EVENT_TICKET", id: evtItem.id, decision: "APPROVE", bankCreditConfirmed: true, expectedAmountInr: evtItem.amountInr, expectedReferenceCode: evtItem.referenceCode, expectedUtr: evtItem.utr });
    assert.equal(replay.status, 200);
    assert.equal(replay.json.outcome, "ALREADY_CONFIRMED");
    const afterReplay = (await (await desk.request.get(`${BASE_URL}/api/bookings`)).json()).bookings.find((b) => b.referenceCode === evtD.referenceCode);
    assert.equal(afterReplay.tickets.length, ticketCount, "replayed approval issues nothing");
    log(`event ${evtD.referenceCode}: CONFIRMED with ${ticketCount} ticket; replayed approval → ALREADY_CONFIRMED, still ${ticketCount} ticket`);

    // Exclusive Access pass
    const passRow = await findInboxRow(org, passRef, passRef);
    await approveViaDialog(org, passRow);
    await org.getByText(new RegExp(`Verified ₹1,499\\.00 for ${passRef}`)).waitFor({ timeout: 15000 });
    const wallet = await (await passPage.request.get(`${BASE_URL}/api/memberships`)).json();
    const pass = (wallet.memberships ?? wallet.myMemberships ?? []).find?.((m) => m.referenceCode === passRef);
    if (pass) {
      assert.equal(pass.status, "ACTIVE");
      log(`pass ${passRef}: ACTIVE after verification (links unlocked: ${pass.accessLinks?.length ?? 0})`);
    } else {
      const ea = await (await passPage.request.get(`${BASE_URL}/api/exclusive-access`)).json();
      const m = (ea.myMemberships ?? []).find((x) => x.referenceCode === passRef);
      assert.equal(m?.status, "ACTIVE");
      log(`pass ${passRef}: ACTIVE after verification (links unlocked: ${m.accessLinks?.length ?? 0})`);
    }

    // Trip advance
    const tripRow = await findInboxRow(org, tripRef, tripRef);
    await approveViaDialog(org, tripRow);
    await org.getByText(new RegExp(`Verified ₹2,000\\.00 for ${tripRef}`)).waitFor({ timeout: 15000 });
    log(`trip ${tripRef}: advance verified, seat confirmed`);

    // Reject the mobile event claim with a reason.
    const mobRow = await findInboxRow(org, utrs.evtMobile, evtM.referenceCode);
    await mobRow.getByTestId("inbox-open").click();
    const dlg = org.getByTestId("payment-dialog");
    await dlg.getByTestId("dialog-reject-start").click();
    await dlg.getByTestId("dialog-reject-reason").fill("No credit with this UTR found in my bank account.");
    await dlg.getByTestId("dialog-reject-confirm").click();
    await dlg.waitFor({ state: "detached", timeout: 15000 });
    const rej = (await (await mob.request.get(`${BASE_URL}/api/bookings`)).json()).bookings.find((b) => b.referenceCode === evtM.referenceCode);
    assert.equal(rej.status, "REJECTED");
    assert.equal(rej.tickets?.length ?? 0, 0);
    log(`event ${evtM.referenceCode}: rejected with a reason; 0 tickets`);

    // Filters + final inbox state.
    await org.getByTestId("inbox-search").fill("");
    await org.getByTestId("inbox-status-filter").selectOption("CONFIRMED");
    await org.getByTestId("inbox-kind-filter").selectOption("");
    await org.locator(`[data-testid="inbox-row"][data-ref="${evtD.referenceCode}"]`).waitFor({ timeout: 15000 });
    await shot(org, "09-organiser-inbox-verified-filter");
    await org.setViewportSize({ width: 390, height: 844 });
    await org.getByTestId("inbox-status-filter").selectOption("AWAITING_ORGANISER_VERIFICATION");
    await org.getByTestId("inbox-status-filter").selectOption("");
    await org.locator('[data-testid="inbox-row"]').first().waitFor();
    assert.equal(
      await org.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1),
      false,
      "organiser inbox must not overflow horizontally on a phone (table scrolls inside its card)"
    );
    await shot(org, "10-organiser-inbox-mobile");
    log("inbox status filter (CONFIRMED) lists verified claims; inbox renders on a 390px phone");

    // Buyer sees the confirmed state and tickets.
    await desk.goto(`${BASE_URL}/bookings`, { waitUntil: "load" }); await settle(desk);
    const deskBadge = desk.getByTestId(`booking-status-badge-${evtD.referenceCode}`);
    await deskBadge.waitFor({ timeout: 15000 });
    assert.match(await deskBadge.innerText(), /PAYMENT VERIFIED/i, "buyer wallet shows the verified booking");
    await desk.getByTestId(`booking-card-${evtD.referenceCode}`).scrollIntoViewIfNeeded();
    await shot(desk, "11-buyer-wallet-after-verification");
    log(`buyer wallet shows ${evtD.referenceCode} as PAID / PAYMENT VERIFIED after organiser verification`);

    console.log(`\nPhase 1 Direct UPI E2E PASSED against ${BASE_URL} (${evidence.length} checks). Screenshots: ${SHOTS}`);
  } catch (err) {
    // Failure evidence: screenshot every open page before the browser closes.
    let i = 0;
    for (const p of openPages) {
      if (p.isClosed()) continue;
      await p.screenshot({ path: path.join(SHOTS, `failure-${++i}.png`), fullPage: true }).catch(() => {});
    }
    console.error("Phase 1 Direct UPI E2E check failed (teardown follows):", err?.message ?? err);
    throw err;
  } finally {
    if (org && !org.isClosed()) {
      // Teardown never throws: a teardown error must not mask the original failure.
      // Each request is retried, because a shared Preview must be left as it was found.
      const attempt = async (label, fn) => {
        for (let i = 1; i <= 3; i++) {
          try {
            const r = await fn();
            console.log(`  teardown: ${label} (HTTP ${r.status()})`);
            if (r.ok()) return;
          } catch (e) {
            console.log(`  teardown: ${label} attempt ${i} failed: ${e?.message?.split("\n")[0]}`);
          }
        }
        console.log(`  teardown: ${label} NOT CONFIRMED. Check and restore it manually.`);
      };
      if (originalProfile) {
        await attempt(`organiser payment profile restored (upiEnabled=${Boolean(originalProfile.upiEnabled)})`, () =>
          org.request.put(`${BASE_URL}/api/organiser/organizations/${ORG_ID}/payment-profile`, {
            timeout: 60000,
            data: {
              upiEnabled: Boolean(originalProfile.upiEnabled),
              upiId: originalProfile.upiId ?? undefined,
              payeeDisplayName: originalProfile.payeeDisplayName ?? undefined,
              paymentInstructions: originalProfile.paymentInstructions ?? undefined
            }
          })
        );
      }
      if (createdPlanId) {
        await attempt("e2e pass plan archived", () =>
          org.request.patch(`${BASE_URL}/api/organiser/exclusive-access`, {
            timeout: 60000,
            data: { organizationId: ORG_ID, planId: createdPlanId, planAction: "ARCHIVE" }
          })
        );
      }
    }
    await browser.close();
  }
}

main().catch((err) => {
  console.error("Phase 1 Direct UPI E2E FAILED:", err);
  process.exit(1);
});
