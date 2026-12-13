/**
 * Checkout UPI mobile hardening — responsive e2e across phone, landscape phone,
 * touch tablet and desktop-with-mouse.
 *
 *   E2E_BASE_URL=http://127.0.0.1:3100 node tests/e2e-upi-mobile-hardening.mjs
 *
 * Optional: E2E_SCREENSHOT_DIR, E2E_VERCEL_BYPASS (Preview protection bypass secret).
 *
 * Why: NPCI OC-76A blocks P2P intent payments (UPI app opened from a link) and caps
 * P2P "QR share & pay" (gallery QR) at ₹2,000. Buyers must pay by "Pay to UPI ID"
 * or by scanning the QR live. This run asserts, per viewport:
 *  - event tickets and passes (linear checkout): phones/tablets get "Pay to UPI ID" with copy
 *    buttons and the QR folded away; only desktop-with-mouse gets the large QR
 *  - trip advance (Direct UPI panel): copy-first layout, "Save QR image" hidden above ₹2,000,
 *    and the bank-limit help box with the UPI ID + exact amount
 *  - zero upi:/tez:/phonepe:/paytmmp:/gpay: anchors
 *  - the QR decodes to exactly pa/pn/am/cu/tn with the exact server amount
 *  - "I've paid" / UTR submit → awaiting the organiser, and NO tickets / pass / seat
 *  - no horizontal scroll at 360px; every tap target is >= 44px
 *
 * Teardown restores the organiser's original payment profile and archives the pass plan
 * it created, even on failure. The trip it creates stays (trips have no unpublish action).
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import jsQR from "jsqr";
import { PNG } from "pngjs";
import { launchPortableChromium } from "./e2e-browser.mjs";
import { amountTextOf, bookTicketsToPay, checkoutView, claimPaid, joinPassToPay } from "./checkout-e2e-helpers.mjs";

const BASE_URL = (process.env.E2E_BASE_URL || "http://127.0.0.1:3100").replace(/\/$/, "");
const SHOTS = process.env.E2E_SCREENSHOT_DIR || path.join(os.tmpdir(), "nlz-upi-hardening-e2e");
const BYPASS = process.env.E2E_VERCEL_BYPASS?.trim();
const EVENT_SLUG = process.env.E2E_EVENT_SLUG || "solstice-soundwave-bengaluru-2026";
const ORG_ID = "org-nightlifez-originals";
const RUN = Date.now().toString(36).toUpperCase();
const UPI_ID = "nightlifez.hardening@okicici";
const PAYEE = "Nightlifez Originals";
const GALLERY_QR_LIMIT = 2000;
fs.mkdirSync(SHOTS, { recursive: true });

const ANDROID_UA =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36";
const IPAD_UA =
  "Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";

const VIEWPORTS = {
  phone: { viewport: { width: 360, height: 800 }, isMobile: true, hasTouch: true, userAgent: ANDROID_UA },
  landscape: { viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true, userAgent: ANDROID_UA },
  tablet: { viewport: { width: 820, height: 1180 }, isMobile: true, hasTouch: true, userAgent: IPAD_UA },
  desktop: { viewport: { width: 1440, height: 900 } }
};

const openPages = [];
let checks = 0;
const log = (msg) => {
  checks += 1;
  console.log(`  ✓ ${msg}`);
};

async function newContext(browser, opts = {}) {
  const extraHTTPHeaders = BYPASS ? { "x-vercel-protection-bypass": BYPASS, "x-vercel-set-bypass-cookie": "true" } : undefined;
  const ctx = await browser.newContext({ ...opts, extraHTTPHeaders });
  ctx.setDefaultNavigationTimeout(60000);
  await ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: new URL(BASE_URL).origin });
  ctx.on("page", (p) => openPages.push(p));
  return ctx;
}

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

/** Zero UPI app-launch anchors, form actions or meta refreshes anywhere on the page. */
async function assertNoUpiIntentLinks(page, where) {
  const n = await page
    .locator(
      ['a[href^="upi:" i]', 'a[href^="tez:" i]', 'a[href^="phonepe:" i]', 'a[href^="paytmmp:" i]', 'a[href^="gpay:" i]', 'a[href*="upi/pay"]', 'form[action^="upi:" i]', 'meta[http-equiv="refresh" i][content*="upi:" i]'].join(", ")
    )
    .count();
  assert.equal(n, 0, `${where}: buyer UI must not contain UPI intent / app deep links`);
}

async function decodeQrImg(locator) {
  const src = await locator.getAttribute("src");
  assert.ok(src?.startsWith("data:image/png;base64,"), "QR must be a PNG data URL");
  const png = PNG.sync.read(Buffer.from(src.replace(/^data:image\/png;base64,/, ""), "base64"));
  const decoded = jsQR(new Uint8ClampedArray(png.data), png.width, png.height);
  assert.ok(decoded, "QR must decode");
  assert.match(decoded.data, /^upi:\/\/pay\?/);
  const params = new URL(decoded.data.replace("upi://pay", "https://x/pay")).searchParams;
  return { keys: [...params.keys()], params: Object.fromEntries(params) };
}

function assertQr(qr, { amountText, reference, where }) {
  assert.deepEqual(qr.keys, ["pa", "pn", "am", "cu", "tn"], `${where}: QR carries exactly pa/pn/am/cu/tn`);
  assert.equal(qr.params.pa, UPI_ID, `${where}: QR pa`);
  assert.equal(qr.params.pn, PAYEE, `${where}: QR pn`);
  assert.equal(qr.params.am, amountText, `${where}: QR am is the exact server amount`);
  assert.equal(qr.params.cu, "INR", `${where}: QR cu`);
  assert.ok(qr.params.tn.includes(reference), `${where}: QR tn carries the reference`);
}

async function assertNoHorizontalScroll(page, where) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  assert.equal(overflow, false, `${where}: page must not scroll horizontally`);
}

/** Every visible interactive control inside the payment panel is at least 44×44 CSS px. */
async function assertTapTargets(page, prefix, where) {
  const small = await page.evaluate((p) => {
    const panel = document.querySelector(`[data-testid="${p}-payment-panel"]`);
    if (!panel) return ["panel missing"];
    const out = [];
    for (const el of panel.querySelectorAll("button, a[href], input, select, textarea, summary")) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) continue; // not rendered at this viewport
      if (r.height < 44 || r.width < 44) {
        out.push(`${el.tagName.toLowerCase()}[${el.getAttribute("data-testid") ?? el.textContent?.trim().slice(0, 30)}] ${Math.round(r.width)}×${Math.round(r.height)}`);
      }
    }
    return out;
  }, prefix);
  assert.deepEqual(small, [], `${where}: tap targets under 44px`);
}

/** Opens the bank-limit help box and checks it gives the exact UPI ID and server amount. */
async function assertBankLimitHelp(page, prefix, amountText, where) {
  const help = page.getByTestId(`${prefix}-bank-limit-help`);
  assert.equal(await help.count(), 1, `${where}: bank-limit help box present`);
  assert.equal(await help.evaluate((el) => el.tagName), "DETAILS", `${where}: help is collapsible`);
  await help.locator("summary").click();
  const text = await help.innerText();
  assert.match(text, /exceeded the bank limit/i);
  assert.match(text, /No money was debited/);
  assert.match(text, /Pay to UPI ID/);
  assert.ok(text.includes(UPI_ID), `${where}: help gives the UPI ID`);
  assert.ok(text.includes(amountText), `${where}: help gives the exact amount ${amountText}`);
}

/** Mobile QR toggle: QR decodes; Save QR image only at or below ₹2,000. */
async function checkMobileQr(page, prefix, { amountText, reference, where }) {
  await page.getByTestId(`${prefix}-mobile-qr-toggle`).click();
  const img = page.getByTestId(`${prefix}-mobile-qr-img`);
  await img.waitFor();
  assertQr(await decodeQrImg(img), { amountText, reference, where });
  const saveCount = await page.getByTestId(`${prefix}-save-qr-link`).count();
  const note = await page.getByTestId(`${prefix}-mobile-qr-note`).innerText();
  if (Number(amountText) > GALLERY_QR_LIMIT) {
    assert.equal(saveCount, 0, `${where}: Save QR image hidden above ₹2,000 (amount ${amountText})`);
    assert.match(note, /live/i, `${where}: tells the buyer to scan live`);
    assert.match(note, /Pay to UPI ID/, `${where}: or use Pay to UPI ID`);
  } else {
    assert.equal(saveCount, 1, `${where}: Save QR image offered at or below ₹2,000 (amount ${amountText})`);
    const href = await page.getByTestId(`${prefix}-save-qr-link`).getAttribute("href");
    assert.ok(href?.startsWith("data:image/png;base64,"), "Save QR image downloads a PNG, never a UPI link");
  }
  return saveCount;
}

async function assertMobileLayout(page, prefix, where) {
  await page.getByTestId(`${prefix}-mobile-layout`).waitFor();
  assert.equal(await page.getByTestId(`${prefix}-mobile-layout`).isVisible(), true, `${where}: mobile layout visible`);
  assert.equal(await page.getByTestId(`${prefix}-desktop-layout`).isVisible(), false, `${where}: no large desktop QR`);
  const wizard = page.getByTestId("android-upi-wizard");
  if ((await wizard.count()) > 0) {
    assert.equal(await wizard.getAttribute("data-step"), "1", `${where}: Android trip wizard starts at Step 1`);
    assert.equal((await page.getByTestId("pay-upi-id-value").innerText()).trim(), UPI_ID, `${where}: Step 1 shows UPI ID`);
    await page.getByTestId("wizard-copy-upi-btn").click();
    await page.getByTestId("wizard-copied-confirm").waitFor();
    await page.getByTestId("wizard-continue-btn").click(); // Step 2: Open app
    await page.getByTestId("wizard-open-app-instructions").waitFor();
    await page.getByTestId("wizard-continue-btn").click(); // Step 3: Copy amount
    await page.getByTestId("wizard-copy-amount-btn").click();
    await page.getByTestId("wizard-amount-copied-confirm").waitFor();
    await page.getByTestId("wizard-continue-btn").click(); // Step 4: Verify & pay
    assert.match(await page.getByTestId("wizard-verify-checklist").innerText(), new RegExp(UPI_ID), `${where}: Step 4 verify checklist`);
  } else {
    assert.equal((await page.getByTestId(`${prefix}-primary-copy-btn`).innerText()).trim(), "Copy UPI ID & Amount");
    assert.match(await page.getByTestId(`${prefix}-mobile-primary-heading`).innerText(), /Pay to UPI ID/);
  }
}

/** Linear checkout pay screen on a phone/tablet: Android uses 5-step manual wizard; iOS keeps Pay-to-UPI-ID. */
async function assertCheckoutMobileLayout(page, where) {
  await page.getByTestId("checkout-pay").waitFor();
  assert.equal(await page.getByTestId("pay-qr").isVisible(), false, `${where}: no large desktop QR`);
  const wizard = page.getByTestId("android-upi-wizard");
  if ((await wizard.count()) > 0) {
    assert.equal(await wizard.getAttribute("data-step"), "1", `${where}: Android wizard starts at Step 1`);
    assert.equal((await page.getByTestId("pay-upi-id-value").innerText()).trim(), UPI_ID, `${where}: Step 1 full UPI ID`);
    await page.getByTestId("wizard-copy-upi-btn").click();
    await page.getByTestId("wizard-copied-confirm").waitFor();
    await page.getByTestId("wizard-continue-btn").click(); // Step 2
    await page.getByTestId("wizard-open-app-instructions").waitFor();
    await page.getByTestId("wizard-continue-btn").click(); // Step 3
    await page.getByTestId("wizard-copy-amount-btn").click();
    await page.getByTestId("wizard-amount-copied-confirm").waitFor();
    await page.getByTestId("wizard-continue-btn").click(); // Step 4
    assert.match(await page.getByTestId("wizard-verify-checklist").innerText(), new RegExp(UPI_ID), `${where}: Step 4 verify checklist`);
  } else {
    const steps = (await page.getByTestId("pay-steps").count()) ? page.getByTestId("pay-steps") : page.getByTestId("pay-app-grid");
    assert.match(await steps.innerText(), /Pay to UPI ID/, `${where}: tells the buyer to Pay to UPI ID`);
    assert.equal((await page.getByTestId("pay-upi-id-value").innerText()).trim(), UPI_ID, `${where}: full UPI ID`);
    await page.getByTestId("pay-upi-id-copy").waitFor();
    await page.getByTestId("pay-amount-row-copy").waitFor();
  }
}

/** Every visible control on the checkout pay screen is at least 44×44 CSS px. */
async function assertCheckoutTapTargets(page, where) {
  const small = await page.evaluate(() => {
    const screen = document.querySelector('[data-testid="checkout-pay"], [data-testid="checkout-waiting"]');
    if (!screen) return ["screen missing"];
    const out = [];
    for (const el of screen.querySelectorAll("button, a[href], input, select, textarea, summary")) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) continue;
      if (r.height < 44 || r.width < 44) out.push(`${el.tagName.toLowerCase()}[${el.getAttribute("data-testid") ?? el.textContent?.trim().slice(0, 30)}] ${Math.round(r.width)}×${Math.round(r.height)}`);
    }
    return out;
  });
  assert.deepEqual(small, [], `${where}: tap targets under 44px`);
}

/** "Paying from another phone? Show QR" → the QR decodes to the exact server amount. */
async function checkCheckoutMobileQr(page, { amountText, reference, where }) {
  await page.getByTestId("pay-qr-toggle").click();
  const img = page.getByTestId("pay-qr-mobile");
  await img.waitFor();
  assertQr(await decodeQrImg(img), { amountText, reference, where });
}

async function bookEventToPay(page, { qty, phone }) {
  const booked = await bookTicketsToPay(page, { baseUrl: BASE_URL, eventSlug: EVENT_SLUG, qty, phone });
  const amountText = amountTextOf(await page.getByTestId("pay-amount").innerText());
  return { reference: booked.referenceCode, amountText, bookingId: booked.bookingId };
}

async function submitUtr(page, prefix, utr) {
  await page.getByTestId(`${prefix}-utr-input`).fill(utr);
  await page.getByTestId(`${prefix}-submit-utr-btn`).click();
  await page.getByTestId(`${prefix}-submit-message`).waitFor({ timeout: 15000 });
  await page.locator(`[data-testid="${prefix}-payment-panel"][data-payment-status="AWAITING_ORGANISER_VERIFICATION"]`).waitFor({ timeout: 15000 });
}

/** The server's own record: exact amount, awaiting verification, zero tickets. */
async function assertEventAwaitingNoTickets(page, reference, amountText, where) {
  const res = await page.request.get(`${BASE_URL}/api/bookings`);
  assert.equal(res.status(), 200);
  const b = (await res.json()).bookings.find((x) => x.referenceCode === reference);
  assert.ok(b, `${where}: booking ${reference} visible to its buyer`);
  assert.equal(b.status, "AWAITING_PAYMENT_VERIFICATION", `${where}: booking awaits organiser verification`);
  assert.equal(b.tickets?.length ?? 0, 0, `${where}: "I've paid" issues NO tickets`);
  assert.equal(Number(b.totalInr).toFixed(2), amountText, `${where}: displayed/QR amount equals server total`);
  assert.equal(await page.getByText(/Issued Digital QR Passes/i).count(), 0);
}

async function main() {
  const browser = await launchPortableChromium();
  const utr = (tag) => `${RUN}${tag}`.padEnd(12, "7").slice(0, 12);
  let org = null;
  let originalProfile = null;
  let createdPlanId = null;
  try {
    // ── Organiser: Direct UPI + a pass (₹2,500) and a trip (advance ₹2,450) above the gallery cap
    const orgCtx = await newContext(browser, VIEWPORTS.desktop);
    org = await orgCtx.newPage();
    await loginWithPhoneOtp(org, "9876500005");
    const profRes = await org.request.get(`${BASE_URL}/api/organiser/organizations/${ORG_ID}/payment-profile`);
    assert.equal(profRes.status(), 200, await profRes.text());
    originalProfile = (await profRes.json()).profile ?? { upiEnabled: false };
    const put = await org.request.put(`${BASE_URL}/api/organiser/organizations/${ORG_ID}/payment-profile`, {
      data: { upiEnabled: true, upiId: UPI_ID, payeeDisplayName: PAYEE, paymentInstructions: "Add your booking reference in the UPI note." }
    });
    assert.equal(put.status(), 200, await put.text());
    const planRes = await org.request.post(`${BASE_URL}/api/organiser/exclusive-access`, {
      data: {
        organizationId: ORG_ID,
        name: `Hardening Circle ${RUN}`,
        description: "UPI hardening e2e circle",
        priceInr: 2500,
        durationDays: 30,
        perks: ["Priority entry"],
        privateInviteUrl: "https://chat.whatsapp.com/hardening-e2e",
        status: "PUBLISHED"
      }
    });
    assert.equal(planRes.status(), 201, await planRes.text());
    const plan = (await planRes.json()).plan;
    createdPlanId = plan.id;
    const tripRes = await org.request.post(`${BASE_URL}/api/organiser/trips`, {
      data: {
        organizationId: ORG_ID,
        title: `Hardening Gokarna ${RUN}`,
        destination: "Gokarna",
        citySlug: "bengaluru",
        departureLabel: "Fri 9 PM",
        returnLabel: "Sun 8 PM",
        priceInr: 7000,
        advanceInr: 2450,
        totalSeats: 10,
        pickupPoints: [{ id: "pk_hard", label: "Majestic", timeLabel: "9 PM", address: "Majestic" }],
        summary: "UPI hardening e2e trip"
      }
    });
    assert.equal(tripRes.status(), 201, await tripRes.text());
    const trip = (await tripRes.json()).trip;
    log(`organiser Direct UPI set; pass ₹2,500 and trip advance ₹2,450 created`);

    // ── 360×800 portrait phone: event tickets; trip advance above ₹2,000 ────────
    {
      const ctx = await newContext(browser, VIEWPORTS.phone);
      const page = await ctx.newPage();
      const where = "360×800 event";
      const evt = await bookEventToPay(page, { qty: 2, phone: "+919876500001" });
      await assertCheckoutMobileLayout(page, where);
      await assertNoUpiIntentLinks(page, where);
      await assertNoHorizontalScroll(page, where);
      await checkCheckoutMobileQr(page, { amountText: evt.amountText, reference: evt.reference, where });
      await assertNoHorizontalScroll(page, `${where} (QR open)`);
      await assertCheckoutTapTargets(page, where);
      await shot(page, "hardening-01-phone-360-event");
      await claimPaid(page, { payerName: "Phone Buyer", utr: utr("PH") });
      await assertEventAwaitingNoTickets(page, evt.reference, evt.amountText, where);
      await assertCheckoutTapTargets(page, `${where} waiting screen`);
      log(`${where} ${evt.reference} ₹${evt.amountText}: Pay-to-UPI-ID layout, QR exact, 44px targets, no h-scroll, I've paid → awaiting, 0 tickets`);

      const tw = "360×800 trip";
      await page.goto(`${BASE_URL}/trips`, { waitUntil: "load" }); await settle(page);
      const card = page.locator("div.rounded-2xl", { hasText: trip.title }).last();
      await card.getByRole("button", { name: "Book Seat" }).click();
      await page.getByPlaceholder("Full Name").fill("Trip Phone Buyer");
      await page.getByPlaceholder("Email").fill(`trip.${RUN}@nightlifez.test`);
      await page.getByPlaceholder("Phone (+91...)").fill("+919812300199");
      await page.getByRole("button", { name: /Request Seat & Pay Advance/ }).click();
      await page.getByTestId("trip-upi-payment-panel").waitFor({ timeout: 15000 });
      assert.equal((await page.getByTestId("pay-amount").innerText()).trim(), "₹2,450.00");
      const tripRef = (await page.getByTestId("wizard-review-ref").innerText()).trim();
      await assertMobileLayout(page, "trip-upi", tw);
      await assertNoUpiIntentLinks(page, tw);
      await page.getByTestId("pay-qr-toggle").click();
      const tripQrImg = page.getByTestId("pay-qr-mobile");
      await tripQrImg.waitFor();
      assertQr(await decodeQrImg(tripQrImg), { amountText: "2450.00", reference: tripRef, where: tw });
      await assertNoHorizontalScroll(page, tw);
      await assertTapTargets(page, "trip-upi", tw);
      await page.getByTestId("wizard-continue-btn").click();
      await submitUtr(page, "trip-upi", utr("TR"));
      assert.notEqual(await page.getByTestId("trip-upi-payment-panel").getAttribute("data-payment-status"), "CONFIRMED");
      await shot(page, "hardening-02-phone-360-trip-above-cap");
      log(`${tw} ${tripRef} ₹2,450.00: 5-step Android wizard, QR fallback exact, 44px targets, no h-scroll, UTR → awaiting (seat not confirmed)`);
      await ctx.close();
    }

    // ── 844×390 landscape phone: event tickets ──────────────────────────────────
    {
      const ctx = await newContext(browser, VIEWPORTS.landscape);
      const page = await ctx.newPage();
      const where = "844×390 landscape event";
      const evt = await bookEventToPay(page, { qty: 1, phone: "+919876500012" });
      await assertCheckoutMobileLayout(page, where);
      await assertNoUpiIntentLinks(page, where);
      await checkCheckoutMobileQr(page, { amountText: evt.amountText, reference: evt.reference, where });
      await assertNoHorizontalScroll(page, where);
      await assertCheckoutTapTargets(page, where);
      await shot(page, "hardening-03-landscape-844-event");
      await claimPaid(page, { payerName: "Landscape Buyer", utr: utr("LS") });
      await assertEventAwaitingNoTickets(page, evt.reference, evt.amountText, where);
      log(`${where} ${evt.reference} ₹${evt.amountText}: Pay-to-UPI-ID layout (not desktop QR), QR exact, I've paid → awaiting, 0 tickets`);
      await ctx.close();
    }

    // ── 820×1180 touch tablet: Exclusive Access pass above ₹2,000 ───────────────
    {
      const ctx = await newContext(browser, VIEWPORTS.tablet);
      const page = await ctx.newPage();
      const where = "820×1180 tablet pass";
      await page.goto(`${BASE_URL}/exclusive-access`, { waitUntil: "load" }); await settle(page);
      await page.getByTestId(`join-plan-${plan.id}`).click();
      await page.waitForURL(`**/exclusive-access/join/${plan.id}`);
      const pass = await joinPassToPay(page, { baseUrl: BASE_URL, planId: plan.id, phone: "+919876500003" });
      assert.equal((await page.getByTestId("pay-amount").innerText()).trim(), "₹2,500.00");
      const passRef = pass.referenceCode;
      assert.match(passRef, /^MEM-/, "membership reference");
      await assertCheckoutMobileLayout(page, where);
      await assertNoUpiIntentLinks(page, where);
      await checkCheckoutMobileQr(page, { amountText: "2500.00", reference: passRef, where });
      await assertNoHorizontalScroll(page, where);
      await assertCheckoutTapTargets(page, where);
      await claimPaid(page, { payerName: "Tablet Buyer", utr: utr("TB") });
      const after = await checkoutView(page, BASE_URL, "pass", pass.membershipId);
      assert.equal(after.checkout.state, "WAITING", `${where}: pass awaits the organiser`);
      assert.equal(after.checkout.accessLinks.length, 0, `${where}: no member links before Confirm`);
      await shot(page, "hardening-04-tablet-820-pass");
      log(`${where} ${passRef} ₹2,500.00: Pay-to-UPI-ID layout on touch tablet, QR exact, I've paid → waiting (pass not active)`);
      await ctx.close();
    }

    // ── 1440×900 desktop with mouse: large QR ───────────────────────────────────
    {
      const ctx = await newContext(browser, VIEWPORTS.desktop);
      const page = await ctx.newPage();
      const where = "1440×900 desktop event";
      const evt = await bookEventToPay(page, { qty: 2, phone: "+919876500001" });
      const img = page.getByTestId("pay-qr");
      await img.waitFor();
      assert.equal(await page.getByTestId("pay-qr-toggle").isVisible(), false, `${where}: no "another phone" toggle`);
      const box = await img.boundingBox();
      assert.ok(box && box.width >= 240, `${where}: large QR (got ${box?.width}px)`);
      assertQr(await decodeQrImg(img), { amountText: evt.amountText, reference: evt.reference, where });
      await assertNoUpiIntentLinks(page, where);
      assert.match(await page.getByTestId("pay-steps").innerText(), /Pay to UPI ID/);
      await shot(page, "hardening-05-desktop-1440-event");
      await claimPaid(page, { payerName: "Desktop Buyer", utr: utr("DK") });
      await assertEventAwaitingNoTickets(page, evt.reference, evt.amountText, where);
      log(`${where} ${evt.reference} ₹${evt.amountText}: large QR (${Math.round(box.width)}px) decodes exact pa/pn/am/cu/tn, I've paid → awaiting, 0 tickets`);
      await ctx.close();
    }

    console.log(`\nUPI mobile hardening E2E PASSED against ${BASE_URL} (${checks} checks). Screenshots: ${SHOTS}`);
  } catch (err) {
    let i = 0;
    for (const p of openPages) {
      if (p.isClosed()) continue;
      await p.screenshot({ path: path.join(SHOTS, `hardening-failure-${++i}.png`), fullPage: true }).catch(() => {});
    }
    throw err;
  } finally {
    if (org && !org.isClosed()) {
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
  console.error("UPI mobile hardening E2E FAILED:", err);
  process.exit(1);
});
