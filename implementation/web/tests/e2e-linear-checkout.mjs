/**
 * Linear checkout + pay experiment, end to end in a real browser, against a local production
 * build and a throwaway Postgres.
 *
 *   E2E_BASE_URL=http://127.0.0.1:3210 E2E_VARIANT=yano \
 *   E2E_DATABASE_URL=postgres://…@127.0.0.1/nlz_checkout_e2e \
 *   E2E_PROD_BASE_URL=http://127.0.0.1:3211 node tests/e2e-linear-checkout.mjs
 *
 * E2E_VARIANT must match the server's CHECKOUT_PAY_VARIANT. E2E_PROD_BASE_URL is a second
 * server started with VERCEL_ENV=production (for the lab 404 check). E2E_DATABASE_URL (local
 * only) is used to age one hold past CHECKOUT_HOLD_MINUTES instead of waiting.
 *
 * Per viewport (360×800, 844×390, 820×1180, 1440×900): event page → Book now → picker →
 * hold → pay screen with the exact server amount → "I've paid" → waiting → organiser Confirm
 * (bank-credit checkbox) → ticket QR. Plus: reject and expiry return stock; 20 concurrent
 * buyers for the last 5 units never oversell; applaunch navigation carries the package and
 * browser_fallback_url and no pa=/am=/UPI ID; #app-not-opened shows the fallback; a pass
 * end to end; /lab/upi-launch 404s in production.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import jsQR from "jsqr";
import pg from "pg";
import { PNG } from "pngjs";
import { launchPortableChromium } from "./e2e-browser.mjs";
import {
  amountTextOf,
  bookTicketsToPay,
  checkoutView,
  claimPaid,
  joinPassToPay,
  openInboxRow,
  organiserConfirm,
  organiserReject,
  settle
} from "./checkout-e2e-helpers.mjs";

const BASE_URL = (process.env.E2E_BASE_URL || "http://127.0.0.1:3210").replace(/\/$/, "");
const PROD_BASE_URL = process.env.E2E_PROD_BASE_URL?.replace(/\/$/, "");
const VARIANT = process.env.E2E_VARIANT === "applaunch" ? "applaunch" : "yano";
const DB_URL = process.env.E2E_DATABASE_URL?.trim();
const SHOTS = process.env.E2E_SCREENSHOT_DIR || path.join(os.tmpdir(), `nlz-linear-checkout-${VARIANT}`);
const ORG_ID = "org-nightlifez-originals";
const RUN = Date.now().toString(36).toUpperCase();
const UPI_ID = "nightlifez.linear@ybl";
const PAYEE = "Nightlifez Originals";
const BUYER = "+919876500001";
const checkoutConfigSrc = fs.readFileSync(new URL("../../shared/src/checkout.ts", import.meta.url), "utf8");
const HOLD_MINUTES = Number(/export const CHECKOUT_HOLD_MINUTES\s*=\s*(\d+)/.exec(checkoutConfigSrc)?.[1]);
assert.ok(Number.isInteger(HOLD_MINUTES) && HOLD_MINUTES > 0, "CHECKOUT_HOLD_MINUTES must be defined in shared/src/checkout.ts");
const HOLD_TIMER_RE = new RegExp(`^(?:${String(HOLD_MINUTES - 1).padStart(2, "0")}|${String(HOLD_MINUTES).padStart(2, "0")}):\\d\\d$`);
// Waiting-screen poll schedule (first delay, backoff factor, cap), read from the same source.
const pollConst = (name) => Number(new RegExp(`export const ${name}\\s*=\\s*([\\d_.]+)`).exec(checkoutConfigSrc)?.[1]?.replace(/_/g, ""));
const POLL_MS = pollConst("CHECKOUT_POLL_MS");
const POLL_MAX_MS = pollConst("CHECKOUT_POLL_MAX_MS");
const POLL_BACKOFF = pollConst("CHECKOUT_POLL_BACKOFF");
assert.ok(
  Number.isFinite(POLL_MS) && POLL_MS > 0 && Number.isFinite(POLL_BACKOFF) && POLL_BACKOFF >= 1 && Number.isFinite(POLL_MAX_MS) && POLL_MAX_MS >= POLL_MS,
  "CHECKOUT_POLL_MS / CHECKOUT_POLL_MAX_MS / CHECKOUT_POLL_BACKOFF must be defined in shared/src/checkout.ts"
);
const SECOND_POLL_MS = Math.min(POLL_MAX_MS, Math.round(POLL_MS * POLL_BACKOFF));
fs.mkdirSync(SHOTS, { recursive: true });
if (DB_URL && !["127.0.0.1", "localhost"].includes(new URL(DB_URL).hostname)) throw new Error("E2E_DATABASE_URL must be local");

const ANDROID_UA =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
const IPAD_UA =
  "Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
const VIEWPORTS = [
  { name: "360x800", android: true, opts: { viewport: { width: 360, height: 800 }, isMobile: true, hasTouch: true, userAgent: ANDROID_UA } },
  { name: "844x390", android: true, opts: { viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true, userAgent: ANDROID_UA } },
  { name: "820x1180", android: false, opts: { viewport: { width: 820, height: 1180 }, isMobile: true, hasTouch: true, userAgent: IPAD_UA } },
  { name: "1440x900", android: false, opts: { viewport: { width: 1440, height: 900 } } }
];

let checks = 0;
const log = (msg) => {
  checks += 1;
  console.log(`  ✓ ${msg}`);
};
let utrSeq = 0;
const nextUtr = () => `${Date.now()}${++utrSeq}`.slice(-12);

async function newContext(browser, opts = {}) {
  const ctx = await browser.newContext(opts);
  ctx.setDefaultNavigationTimeout(60000);
  await ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: new URL(BASE_URL).origin });
  return ctx;
}

async function shot(page, name) {
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true }).catch(() => {});
}

async function loginWithPhoneOtp(page, phone) {
  await page.goto(`${BASE_URL}/account`, { waitUntil: "load" });
  await settle(page);
  await page.locator("#nlz-phone-input").fill(phone);
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  const otp = await page.getByTestId("preview-synthetic-otp").innerText();
  await page.locator("#nlz-otp-input").fill(otp.trim());
  await page.getByRole("button", { name: "Verify & Continue", exact: true }).click();
  await page.getByText(/Sign Out/i).waitFor({ timeout: 15000 });
}

async function decodeQr(locator) {
  const src = await locator.getAttribute("src");
  assert.ok(src?.startsWith("data:image/png;base64,"), "QR is a PNG data URL");
  const png = PNG.sync.read(Buffer.from(src.replace(/^data:image\/png;base64,/, ""), "base64"));
  const decoded = jsQR(new Uint8ClampedArray(png.data), png.width, png.height);
  assert.ok(decoded, "QR decodes");
  return decoded.data;
}

/** No sideways scroll; every control ≥ 44px; one primary action (none while only waiting). */
async function assertMobileRules(page, screen, where, primaries = 1) {
  const r = await page.evaluate((id) => {
    const root = document.querySelector(`[data-testid="${id}"]`);
    if (!root) return { missing: true };
    const small = [];
    for (const el of root.querySelectorAll("button, a[href], input:not([type=radio]):not([type=checkbox]), select, summary")) {
      const b = el.getBoundingClientRect();
      if (b.width === 0 && b.height === 0) continue;
      if (b.height < 44 || b.width < 44) small.push(`${el.tagName.toLowerCase()}[${el.getAttribute("data-testid") ?? el.textContent?.trim().slice(0, 24)}] ${Math.round(b.width)}×${Math.round(b.height)}`);
    }
    const primaries = [...document.querySelectorAll('[data-primary="true"]')].filter((el) => el.getBoundingClientRect().height > 0);
    // At the very bottom of the page, the primary action must not sit under the fixed bottom nav.
    let covered = null;
    if (primaries[0]) {
      window.scrollTo(0, document.documentElement.scrollHeight);
      const b = primaries[0].getBoundingClientRect();
      const y = Math.min(b.top + b.height / 2, window.innerHeight - 1);
      const hit = document.elementFromPoint(b.left + b.width / 2, y);
      if (b.top < window.innerHeight && hit && !primaries[0].contains(hit)) covered = hit.closest("nav, header, footer, div")?.className?.toString().slice(0, 60) ?? hit.tagName;
      window.scrollTo(0, 0);
    }
    return {
      overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
      small,
      primaries: primaries.length,
      covered
    };
  }, screen);
  assert.ok(!r.missing, `${where}: ${screen} rendered`);
  assert.equal(r.overflow, false, `${where}: no horizontal scroll on ${screen}`);
  assert.deepEqual(r.small, [], `${where}: tap targets under 44px on ${screen}`);
  assert.equal(r.primaries, primaries, `${where}: ${primaries} primary button(s) on ${screen}`);
  assert.equal(r.covered, null, `${where}: primary button on ${screen} is covered by ${r.covered}`);
}

/** Every navigation the page asks for (intent:// never becomes a network request). */
async function captureNavigations(page) {
  const urls = [];
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Page.enable");
  cdp.on("Page.frameRequestedNavigation", (e) => urls.push(e.url));
  page.on("console", (m) => {
    const hit = /Failed to launch '([^']+)'/.exec(m.text());
    if (hit) urls.push(hit[1]);
  });
  return urls;
}

async function setVisibility(page, state) {
  await page.evaluate((s) => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => s });
    Object.defineProperty(document, "hidden", { configurable: true, get: () => s === "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
  }, state);
}

async function remaining(page, slug, tierId) {
  const res = await page.request.get(`${BASE_URL}/api/checkout/quote?eventSlug=${encodeURIComponent(slug)}`);
  assert.equal(res.status(), 200);
  return (await res.json()).tiers.find((t) => t.id === tierId).remaining;
}

async function main() {
  console.log(`Linear checkout e2e — variant "${VARIANT}" — ${BASE_URL}`);
  const browser = await launchPortableChromium();
  let org = null;
  let originalProfile = null;
  let planId = null;
  try {
    // ── Organiser: Direct UPI, a ₹1 event (big tier + 5-unit race tier) and a ₹1 pass ──────
    org = await (await newContext(browser, { viewport: { width: 1440, height: 900 } })).newPage();
    await loginWithPhoneOtp(org, "9876500005");
    const prof = await org.request.get(`${BASE_URL}/api/organiser/organizations/${ORG_ID}/payment-profile`);
    originalProfile = (await prof.json()).profile ?? { upiEnabled: false };
    const put = await org.request.put(`${BASE_URL}/api/organiser/organizations/${ORG_ID}/payment-profile`, {
      data: { upiEnabled: true, upiId: UPI_ID, payeeDisplayName: PAYEE }
    });
    assert.equal(put.status(), 200, await put.text());
    const evRes = await org.request.post(`${BASE_URL}/api/organiser/events`, {
      data: {
        organizationId: ORG_ID,
        venueSlug: "skyline-amphitheatre-bengaluru",
        title: `Linear Checkout ${VARIANT} ${RUN}`,
        category: "music",
        citySlug: "bengaluru",
        dateLabel: "Sat, 27 Nov 2027 • 8:00 PM",
        startsAt: "2027-11-27T14:30:00.000Z",
        endsAt: "2027-11-27T21:00:00.000Z",
        lifecycleStatus: "PUBLISHED",
        summary: "Linear checkout e2e event.",
        tiers: [
          { sectionId: "sec-ga", name: "Rupee Pass", description: "General", priceInr: 1, totalQuota: 200, maxPerOrder: 4 },
          { sectionId: "sec-vip", name: "Last Five", description: "Race tier", priceInr: 1, totalQuota: 5, maxPerOrder: 1 }
        ]
      }
    });
    assert.ok([200, 201].includes(evRes.status()), await evRes.text());
    const event = (await evRes.json()).event;
    const tier = event.tiers.find((t) => t.name === "Rupee Pass");
    const raceTier = event.tiers.find((t) => t.name === "Last Five");
    const planRes = await org.request.post(`${BASE_URL}/api/organiser/exclusive-access`, {
      data: {
        organizationId: ORG_ID,
        name: `Linear Circle ${VARIANT} ${RUN}`,
        description: "Linear checkout pass",
        priceInr: 1,
        durationDays: 30,
        capacity: 3,
        perks: ["Priority entry"],
        privateInviteUrl: "https://chat.whatsapp.com/linear-e2e",
        status: "PUBLISHED"
      }
    });
    assert.equal(planRes.status(), 201, await planRes.text());
    planId = (await planRes.json()).plan.id;
    log(`organiser set: UPI ${UPI_ID}, event ${event.slug} (₹1), pass plan ${planId} (₹1, 3 spots)`);

    const buyerCtx = await newContext(browser, VIEWPORTS[0].opts);
    const buyer = await buyerCtx.newPage();
    await loginWithPhoneOtp(buyer, BUYER);
    // OTP is limited to 5 per phone / 15 per IP per 10 minutes: the 360px run goes through the
    // picker's own OTP gate in a fresh context; the other viewports reuse this signed-in session.
    const signedIn = await buyerCtx.storageState();

    // ── 20 concurrent buyers for the last 5 units (first, inside one rate-limit window) ──────
    {
      assert.equal(await remaining(buyer, event.slug, raceTier.id), 5);
      // Start in a fresh per-IP booking rate-limit window (25/min), so all 20 requests really race.
      const waitMs = Number(process.env.E2E_RACE_WAIT_MS ?? 61_000);
      if (waitMs > 0) console.log(`  … waiting ${Math.round(waitMs / 1000)}s for a fresh booking rate-limit window`);
      await new Promise((r) => setTimeout(r, waitMs));
      const results = await Promise.all(
        Array.from({ length: 20 }, (_, i) =>
          buyer.request
            .post(`${BASE_URL}/api/bookings`, {
              data: {
                eventSlug: event.slug,
                paymentChannel: "ORGANISER_UPI",
                items: [{ tierId: raceTier.id, quantity: 1 }],
                idempotencyKey: `race-${RUN}-${i}`
              }
            })
            .then(async (r) => ({ status: r.status(), body: await r.json().catch(() => ({})) }))
        )
      );
      const won = results.filter((r) => r.status === 200 || r.status === 201);
      assert.equal(results.filter((r) => r.status === 429).length, 0, "race stayed inside the booking rate limit");
      assert.equal(won.length, 5, `exactly 5 holds: ${JSON.stringify(results.map((r) => r.status))}`);
      assert.equal(await remaining(buyer, event.slug, raceTier.id), 0, "never below zero");
      log("20 concurrent buyers for the last 5 units: exactly 5 holds, 15 refused, stock 0 (no oversell)");
    }

    // ── Each viewport: Book now → picker → pay → I've paid → waiting → Confirm → ticket ─────
    for (const vp of VIEWPORTS) {
      const where = `${VARIANT} ${vp.name}`;
      const ctx = await newContext(browser, vp.name === "360x800" ? vp.opts : { ...vp.opts, storageState: signedIn });
      const page = await ctx.newPage();
      const navs = await captureNavigations(page);
      const before = await remaining(org, event.slug, tier.id);

      const b = await bookTicketsToPay(page, { baseUrl: BASE_URL, eventSlug: event.slug, tierId: tier.id, qty: 1, phone: BUYER, viaEventPage: true });
      assert.equal(await remaining(org, event.slug, tier.id), before - 1, `${where}: Continue held 1 ticket`);
      assert.equal(b.variant, VARIANT, `${where}: server variant`);
      const shownAmount = (await page.getByTestId("pay-amount").innerText()).trim();
      assert.equal(amountTextOf(shownAmount), b.checkout.amountInr.toFixed(2), `${where}: pay screen shows the exact server amount`);
      assert.equal(amountTextOf(b.pickerTotal), b.checkout.amountInr.toFixed(2), `${where}: picker total = server total`);
      assert.equal((await page.getByTestId("pay-payee").innerText()).trim(), PAYEE);
      assert.match(await page.getByTestId("pay-hold-timer").innerText(), HOLD_TIMER_RE, `${where}: ${HOLD_MINUTES}-minute hold timer`);
      assert.equal(await page.getByTestId("pay-variant").getAttribute("data-variant"), vp.android ? "android-manual-wizard" : "yano", `${where}: UI variant`);
      assert.equal(await page.locator('a[href^="upi:" i], a[href^="intent:" i], a[href^="tez:" i], a[href^="phonepe:" i], a[href^="paytmmp:" i]').count(), 0, `${where}: no app links in the page`);
      await assertMobileRules(page, "checkout-pay", where);

      if (vp.android) {
        assert.equal(await page.getByTestId("pay-p2m-intent-btn").count(), 0, `${where}: no UPI intent button on Android`);
        assert.equal(await page.getByTestId("pay-app-grid").count(), 0, `${where}: no app-launch grid on Android`);
        const wiz = page.getByTestId("android-upi-wizard");
        await wiz.waitFor();
        assert.equal(await wiz.getAttribute("data-step"), "1", `${where}: starts on Step 1 (Copy UPI ID)`);
        assert.equal((await page.getByTestId("wizard-review-ref").innerText()).trim(), b.referenceCode);
        assert.equal((await page.getByTestId("pay-upi-id-value").innerText()).trim(), UPI_ID);
        await page.getByTestId("wizard-copy-upi-btn").click();
        await page.getByTestId("wizard-copied-confirm").waitFor();
        assert.equal(await page.evaluate(() => navigator.clipboard.readText()), UPI_ID, `${where}: Step 1 copied exact organiser UPI ID`);
        await shot(page, `${vp.name}-pay-step1`);

        if (vp.name === "360x800") {
          // Verify clipboard permission denied triggers manual-copy fallback without blocking checkout
          await page.evaluate(() => {
            window.__origClipboardObj = navigator.clipboard;
            window.__origExec = document.execCommand?.bind(document);
            Object.defineProperty(navigator, "clipboard", {
              configurable: true,
              value: { writeText: () => Promise.reject(new Error("Denied")) }
            });
            document.execCommand = () => false;
          });
          await page.getByTestId("wizard-copy-upi-btn").click();
          await page.getByTestId("wizard-clipboard-fallback").waitFor();
          assert.equal(await page.getByTestId("wizard-manual-copy-input").inputValue(), UPI_ID);
          await page.evaluate(() => {
            if (window.__origClipboardObj) {
              Object.defineProperty(navigator, "clipboard", {
                configurable: true,
                value: window.__origClipboardObj
              });
            }
            if (window.__origExec) document.execCommand = window.__origExec;
          });
        }

        // Step 1 -> Step 2 (Open UPI app manually)
        await page.getByTestId("wizard-continue-btn").click();
        assert.equal(await wiz.getAttribute("data-step"), "2", `${where}: Step 2 (Open app manually)`);
        const openInstr = await page.getByTestId("wizard-open-app-instructions").innerText();
        assert.match(openInstr, /Open Google Pay, PhonePe, Paytm or your preferred UPI app/);
        assert.match(openInstr, /Pay to UPI ID/);
        assert.ok(openInstr.includes(UPI_ID));
        await assertMobileRules(page, "checkout-pay", `${where} (step 2)`);

        // Step 2 -> Step 3 (Copy and enter exact amount)
        await page.getByTestId("wizard-continue-btn").click();
        assert.equal(await wiz.getAttribute("data-step"), "3", `${where}: Step 3 (Copy Amount)`);
        const a = b.checkout.amountInr;
        const typed = Number.isInteger(a) ? String(a) : a.toFixed(2);
        await page.getByTestId("wizard-copy-amount-btn").click();
        await page.getByTestId("wizard-amount-copied-confirm").waitFor();
        assert.equal(await page.evaluate(() => navigator.clipboard.readText()), typed, `${where}: Step 3 copied exact server amount`);
        assert.match(await page.getByTestId("wizard-amount-instruction").innerText(), /Enter this exact amount manually/i);
        await assertMobileRules(page, "checkout-pay", `${where} (step 3)`);

        if (vp.name === "360x800") {
          // Back navigation preserves booking context
          await page.getByTestId("wizard-back-btn").click();
          assert.equal(await wiz.getAttribute("data-step"), "2");
          await page.getByTestId("wizard-continue-btn").click();
        }

        // Step 3 -> Step 4 (Verify and pay)
        await page.getByTestId("wizard-continue-btn").click();
        assert.equal(await wiz.getAttribute("data-step"), "4", `${where}: Step 4 (Verify and pay)`);
        const checklistText = await page.getByTestId("wizard-verify-checklist").innerText();
        assert.ok(checklistText.includes(PAYEE));
        assert.ok(checklistText.includes(UPI_ID));
        assert.ok(checklistText.includes(shownAmount));
        assert.equal(await page.getByTestId("pay-qr").isVisible(), false, `${where}: no large desktop QR`);
        await page.getByTestId("pay-qr-toggle").click();
        const qrData = await decodeQr(page.getByTestId("pay-qr-mobile"));
        assert.ok(qrData.startsWith("upi://pay?") && qrData.includes(`am=${b.checkout.amountInr.toFixed(2)}`), `${where}: optional QR amount`);
        await assertMobileRules(page, "checkout-pay", `${where} (step 4)`);

        if (vp.name === "360x800") {
          // App-switch simulation & page reload keep step 4 and session (no re-login)
          await setVisibility(page, "hidden");
          await setVisibility(page, "visible");
          assert.equal((await checkoutView(page, BASE_URL, "ticket", b.bookingId)).checkout.state, "PAY", "app switch never confirms");
          await page.reload({ waitUntil: "load" });
          await page.getByTestId("android-upi-wizard").waitFor();
          assert.equal(await page.getByTestId("android-upi-wizard").getAttribute("data-step"), "4", `${where}: refresh preserves wizard step 4 without re-login`);
        }

        // Step 4 -> Step 5 (Return and submit payment reference)
        await page.getByTestId("wizard-continue-btn").click();
        assert.equal(await wiz.getAttribute("data-step"), "5", `${where}: Step 5 (Submit UTR)`);
        await page.getByTestId("wizard-return-instruction").waitFor();
        assert.equal(navs.filter((u) => /^(?:upi|intent):/i.test(u)).length, 0, `${where}: zero UPI/intent navigations`);
      } else {
        assert.equal(await page.getByTestId("pay-upi-id-value").innerText(), UPI_ID);
        assert.equal(await page.getByTestId("pay-qr").isVisible(), vp.name === "1440x900", `${where}: large QR only on desktop`);
        const qr = vp.name === "1440x900"
          ? page.getByTestId("pay-qr")
          : (await page.getByTestId("pay-qr-toggle").click(), page.getByTestId("pay-qr-mobile"));
        const qrData = await decodeQr(qr);
        assert.ok(qrData.startsWith("upi://pay?") && qrData.includes(`am=${b.checkout.amountInr.toFixed(2)}`), `${where}: QR amount`);
        await shot(page, `${vp.name}-pay`);

        assert.equal(await page.getByTestId("pay-app-grid").count(), 0, `${where}: no app grid`);
        assert.match(await page.getByTestId("pay-steps").innerText(), /Pay to UPI ID/);
        await page.getByTestId("pay-amount-row-copy").click();
        const a = b.checkout.amountInr;
        const typed = Number.isInteger(a) ? String(a) : a.toFixed(2); // as typed into a UPI app
        assert.equal(await page.evaluate(() => navigator.clipboard.readText()), typed, `${where}: amount copy is exact`);
        await page.getByTestId("pay-upi-id-copy").click();
        assert.equal(await page.evaluate(() => navigator.clipboard.readText()), UPI_ID);
        await page.getByTestId("pay-ive-paid").click();
      }

      // Submit claim: the name is required; a non-12-digit UTR is a hint, not a block.
      await page.getByTestId("paid-submit").click();
      assert.match(await page.getByTestId("paid-error").innerText(), /name on your UPI account/i, `${where}: payer name required`);
      await assertMobileRules(page, "checkout-pay", `${where} (form)`);
      await page.getByTestId("pay-ive-paid").count().then((n) => assert.equal(n, 0));
      await page.getByTestId("paid-payer-name").fill(`Asha ${vp.name}`);
      const utr = vp.name === "360x800" ? "" : nextUtr();
      if (utr) await page.getByTestId("paid-utr").fill(utr);
      await page.getByTestId("paid-submit").click();
      await page.getByTestId("checkout-waiting").waitFor({ timeout: 20000 });
      assert.equal((await page.getByTestId("waiting-ref").innerText()).trim(), b.referenceCode);
      await assertMobileRules(page, "checkout-waiting", where, 0); // nothing to do but wait
      const waitingView = await checkoutView(page, BASE_URL, "ticket", b.bookingId);
      assert.equal(waitingView.checkout.state, "WAITING");
      assert.equal(waitingView.checkout.tickets.length, 0, `${where}: I've paid issues nothing`);
      await shot(page, `${vp.name}-waiting`);

      // Polling stops while hidden and resumes on return.
      if (vp.name === "360x800") {
        let polls = 0;
        const onReq = (r) => r.url().includes(`/api/checkout/ticket/`) && (polls += 1);
        page.on("request", onReq);
        await page.waitForTimeout(POLL_MS + 1500);
        assert.ok(polls >= 1, `waiting screen polls within ${POLL_MS} ms while visible`);
        await setVisibility(page, "hidden");
        polls = 0;
        await page.waitForTimeout(SECOND_POLL_MS + 1500);
        assert.equal(polls, 0, "no polling while the tab is hidden");
        await setVisibility(page, "visible");
        await page.waitForTimeout(500);
        assert.ok(polls >= 1, "polls at once when visible again");
        page.off("request", onReq);
        log(`${where}: waiting screen polls on schedule (${POLL_MS} ms, x${POLL_BACKOFF} up to ${POLL_MAX_MS} ms), pauses while hidden, resumes on return`);
        // Leave and come back through /bookings.
        await page.goto(`${BASE_URL}/bookings`, { waitUntil: "load" });
        await page.getByTestId(`booking-continue-${b.referenceCode}`).click();
        await page.getByTestId("checkout-waiting").waitFor({ timeout: 20000 });
        log(`${where}: /bookings → "See payment status" returns to the waiting screen`);
      }

      // Organiser: the inbox shows amount, buyer, payer name, optional UTR; Confirm needs the checkbox.
      const row = await openInboxRow(org, BASE_URL, b.referenceCode);
      assert.equal((await row.getByTestId("inbox-payer-name").innerText()).trim(), `Asha ${vp.name}`);
      await row.getByTestId("inbox-open").click();
      const hint = await org.getByTestId("dialog-utr-search-hint").innerText();
      assert.match(hint, /Check your bank SMS or PhonePe Business → Transactions for this amount and time\./);
      await org.keyboard.press("Escape");
      await org.getByTestId("payment-dialog").waitFor({ state: "detached", timeout: 5000 }).catch(async () => {
        await org.getByRole("button", { name: /close|cancel/i }).first().click();
      });
      await organiserConfirm(org, BASE_URL, b.referenceCode);

      // The buyer's waiting screen switches to the ticket on its own (poll).
      await page.getByTestId("checkout-confirmed").waitFor({ timeout: 20000 });
      const done = await checkoutView(page, BASE_URL, "ticket", b.bookingId);
      assert.equal(done.checkout.state, "CONFIRMED");
      assert.equal(await decodeQr(page.getByTestId("ticket-qr").first()), done.checkout.tickets[0].qrToken, `${where}: ticket QR`);
      await assertMobileRules(page, "checkout-confirmed", where);
      await shot(page, `${vp.name}-confirmed`);
      log(`${where}: Book now → hold → ${shownAmount} → I've paid (${utr ? "with" : "without"} UTR) → waiting → organiser Confirm → ticket QR`);
      await ctx.close();
    }

    // ── Reject: the buyer sees why, stock returns ─────────────────────────────────────────
    {
      const where = `${VARIANT} reject`;
      const before = await remaining(org, event.slug, tier.id);
      const b = await bookTicketsToPay(buyer, { baseUrl: BASE_URL, eventSlug: event.slug, tierId: tier.id, qty: 2, phone: BUYER });
      assert.equal(await remaining(org, event.slug, tier.id), before - 2);
      await claimPaid(buyer, { payerName: "Ravi M" });
      await organiserReject(org, BASE_URL, b.referenceCode, "No credit for this amount in my account");
      await buyer.getByTestId("checkout-rejected").waitFor({ timeout: 20000 });
      assert.match(await buyer.getByTestId("ended-body").innerText(), /No credit for this amount in my account/);
      assert.equal(await buyer.getByTestId("retry-btn").getAttribute("href"), `/events/${event.slug}/book`);
      assert.equal(await remaining(org, event.slug, tier.id), before, `${where}: stock returned`);
      await assertMobileRules(buyer, "checkout-rejected", where);
      log(`${where}: buyer sees the reason + Try again; 2 tickets back in stock`);
    }

    // ── Expiry: an unpaid hold older than CHECKOUT_HOLD_MINUTES returns its stock ──────────
    if (DB_URL) {
      const where = `${VARIANT} expiry`;
      const before = await remaining(org, event.slug, tier.id);
      const b = await bookTicketsToPay(buyer, { baseUrl: BASE_URL, eventSlug: event.slug, tierId: tier.id, qty: 1, phone: BUYER });
      assert.equal(await remaining(org, event.slug, tier.id), before - 1);
      const client = new pg.Client({ connectionString: DB_URL });
      await client.connect();
      await client.query(`UPDATE bookings SET payment_expires_at = NOW() - INTERVAL '1 minute' WHERE id = $1`, [b.bookingId]);
      await client.end();
      await buyer.reload({ waitUntil: "load" });
      await buyer.getByTestId("checkout-expired").waitFor({ timeout: 20000 });
      assert.equal(await remaining(org, event.slug, tier.id), before, `${where}: stock returned`);
      log(`${where}: hold aged past ${HOLD_MINUTES} min → "expired" + Try again; stock returned`);
    } else {
      console.log("  ! expiry check skipped (set E2E_DATABASE_URL)");
    }

    // ── Exclusive Access pass end to end ──────────────────────────────────────────────────
    {
      const where = `${VARIANT} pass`;
      // Regression: a signed-in buyer who taps Continue before /api/auth/me answers must go
      // straight to the hold, never through the phone OTP gate (it used to flash and swallow
      // the tap). Slow the lookup down and record whether the gate ever renders.
      await buyer.addInitScript(() => {
        new MutationObserver(() => {
          if (document.querySelector('[data-testid$="otp-phone-input"]')) window.__nlzOtpGateSeen = true;
        }).observe(document, { childList: true, subtree: true });
      });
      await buyer.route("**/api/auth/me", async (route) => {
        await new Promise((r) => setTimeout(r, 1500));
        await route.continue();
      });
      const p = await joinPassToPay(buyer, { baseUrl: BASE_URL, planId, phone: BUYER });
      await buyer.unroute("**/api/auth/me");
      assert.notEqual(await buyer.evaluate(() => window.__nlzOtpGateSeen === true), true, `${where}: OTP gate shown to a signed-in buyer`);
      log(`${where}: signed-in buyer tapping Continue before the session lookup lands skips the OTP gate`);
      assert.equal(amountTextOf(await buyer.getByTestId("pay-amount").innerText()), "1.00");
      await claimPaid(buyer, { payerName: "Asha Pass" });
      await organiserConfirm(org, BASE_URL, p.referenceCode);
      await buyer.getByTestId("checkout-confirmed").waitFor({ timeout: 20000 });
      const done = await checkoutView(buyer, BASE_URL, "pass", p.membershipId);
      assert.equal(await decodeQr(buyer.getByTestId("ticket-qr").first()), done.checkout.tickets[0].qrToken);
      assert.ok(done.checkout.accessLinks.length >= 1, `${where}: group link unlocked`);
      log(`${where}: join → hold → ₹1.00 → I've paid → organiser Confirm → pass QR + group link`);
    }

    // ── Device lab: Preview only ──────────────────────────────────────────────────────────
    {
      const res = await buyer.request.get(`${BASE_URL}/lab/upi-launch`);
      assert.equal(res.status(), 200, "lab is reachable on Preview");
      await buyer.goto(`${BASE_URL}/lab/upi-launch`, { waitUntil: "load" });
      assert.equal(await buyer.locator('[data-testid^="lab-btn-"]').count(), 16);
      if (PROD_BASE_URL) {
        const prod = await fetch(`${PROD_BASE_URL}/lab/upi-launch`);
        assert.equal(prod.status, 404, "lab 404s under VERCEL_ENV=production");
        log("/lab/upi-launch: 200 on Preview (16 buttons), 404 under VERCEL_ENV=production");
      } else {
        console.log("  ! production 404 check skipped (set E2E_PROD_BASE_URL)");
      }
    }
  } finally {
    if (org && originalProfile) {
      await org.request
        .put(`${BASE_URL}/api/organiser/organizations/${ORG_ID}/payment-profile`, {
          data: {
            upiEnabled: Boolean(originalProfile.upiEnabled),
            upiId: originalProfile.upiId ?? undefined,
            payeeDisplayName: originalProfile.payeeDisplayName ?? undefined,
            paymentInstructions: originalProfile.paymentInstructions ?? undefined
          }
        })
        .catch(() => {});
    }
    if (org && planId) {
      await org.request
        .patch(`${BASE_URL}/api/organiser/exclusive-access`, { data: { organizationId: ORG_ID, planId, planAction: "ARCHIVE" } })
        .catch(() => {});
    }
    await browser.close();
  }
  console.log(`\nPASS — ${checks} checks (variant ${VARIANT}). Screenshots: ${SHOTS}`);
}

main().catch((err) => {
  console.error("\nFAIL:", err);
  process.exit(1);
});
