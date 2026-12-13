/**
 * Playwright browser E2E for gated One-Tap UPI P2M Intent Checkout:
 *   - Flag OFF: existing checkout unchanged on Android & Desktop.
 *   - Flag ON:
 *     - Android portrait (360x800) & landscape (844x390): "Pay with any UPI app" primary button,
 *       duplicate-tap lock + launching state, intent://pay?...#Intent;scheme=upi;... URI verification,
 *       #upi-app-unavailable fallback, blocked-launch timeout fallback, return-to-tab non-confirming
 *       prompt -> "I've paid" -> "Payment submitted — awaiting organiser verification" -> organiser
 *       verify -> exactly-once ticket QR.
 *     - Android in-app WebView: unsupported-browser notice + manual fallback.
 *     - iPad/iOS (820x1180): manual fallback, no P2M intent button.
 *     - Desktop (1440x900): preserves large QR, no P2M intent button.
 *     - Exclusive Access pass flow on Android with flag ON.
 *
 * Usage (against a built Next.js server):
 *   E2E_BASE_URL=http://127.0.0.1:3210 E2E_MODE=on node tests/e2e-upi-p2m-intent.mjs
 *   E2E_BASE_URL=http://127.0.0.1:3211 E2E_MODE=off node tests/e2e-upi-p2m-intent.mjs
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import jsQR from "jsqr";
import { PNG } from "pngjs";
import { launchPortableChromium } from "./e2e-browser.mjs";
import {
  amountTextOf,
  bookTicketsToPay,
  checkoutView,
  claimPaid,
  joinPassToPay,
  organiserConfirm,
  settle
} from "./checkout-e2e-helpers.mjs";

const BASE_URL = (process.env.E2E_BASE_URL || "http://127.0.0.1:3210").replace(/\/$/, "");
const MODE = process.env.E2E_MODE === "off" ? "off" : process.env.E2E_MODE === "onetap" ? "onetap" : "on";
const SHOTS = process.env.E2E_SCREENSHOT_DIR || path.join(os.tmpdir(), `nlz-p2m-intent-${MODE}`);
const ORG_ID = "org-nightlifez-originals";
const RUN = Date.now().toString(36).toUpperCase();
const UPI_ID = "nightlifez.merchant@ybl";
const PAYEE = "Nightlifez Originals";
const BUYER = "+919876500001";

fs.mkdirSync(SHOTS, { recursive: true });

const ANDROID_CHROME_UA =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
const ANDROID_WEBVIEW_UA =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8 wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36 Instagram 350.0.0";
const IPAD_UA =
  "Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";

let checks = 0;
const log = (msg) => {
  checks += 1;
  console.log(`  ✓ ${msg}`);
};

async function newContext(browser, opts = {}) {
  const ctx = await browser.newContext(opts);
  ctx.setDefaultNavigationTimeout(60000);
  await ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: new URL(BASE_URL).origin });
  return ctx;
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

async function assertResponsive(page, screen, where, expectedPrimaries = 1) {
  const r = await page.evaluate((id) => {
    const root = document.querySelector(`[data-testid="${id}"]`);
    if (!root) return { missing: true };
    const small = [];
    for (const el of root.querySelectorAll("button, a[href], input:not([type=radio]):not([type=checkbox]), select, summary")) {
      const b = el.getBoundingClientRect();
      if (b.width === 0 && b.height === 0) continue;
      if (b.height < 44 || b.width < 44) {
        small.push(`${el.tagName.toLowerCase()}[${el.getAttribute("data-testid") ?? el.textContent?.trim().slice(0, 24)}] ${Math.round(b.width)}x${Math.round(b.height)}`);
      }
    }
    const primaries = [...document.querySelectorAll('[data-primary="true"]')].filter((el) => el.getBoundingClientRect().height > 0);
    return {
      overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
      small,
      primaries: primaries.length
    };
  }, screen);
  assert.ok(!r.missing, `${where}: ${screen} missing`);
  assert.equal(r.overflow, false, `${where}: horizontal overflow on ${screen}`);
  assert.deepEqual(r.small, [], `${where}: controls smaller than 44px on ${screen}`);
  assert.equal(r.primaries, expectedPrimaries, `${where}: expected ${expectedPrimaries} primary button(s) on ${screen}`);
}

async function setVisibility(page, state) {
  await page.evaluate((s) => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => s });
    Object.defineProperty(document, "hidden", { configurable: true, get: () => s === "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
  }, state);
}

function parseIntentParams(intentUrl) {
  const m = /^intent:\/\/pay\?([^#]+)#Intent;(.*)$/.exec(intentUrl);
  assert.ok(m, `expected intent://pay?...#Intent;..., got: ${intentUrl}`);
  const params = {};
  for (const pair of m[1].split("&")) {
    const eq = pair.indexOf("=");
    params[decodeURIComponent(pair.slice(0, eq))] = decodeURIComponent(pair.slice(eq + 1));
  }
  return { params, extras: m[2] };
}

async function main() {
  console.log(`UPI P2M Intent E2E — mode "${MODE}" — ${BASE_URL}`);
  const browser = await launchPortableChromium();
  let org = null;
  let originalProfile = null;
  let planId = null;

  try {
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
        title: `P2M Intent Test ${MODE} ${RUN}`,
        category: "music",
        citySlug: "bengaluru",
        dateLabel: "Sat, 27 Nov 2027 • 8:00 PM",
        startsAt: "2027-11-27T14:30:00.000Z",
        endsAt: "2027-11-27T21:00:00.000Z",
        lifecycleStatus: "PUBLISHED",
        summary: "P2M intent checkout e2e event.",
        tiers: [{ sectionId: "sec-ga", name: "P2M Pass", description: "General", priceInr: 10, totalQuota: 100, maxPerOrder: 4 }]
      }
    });
    assert.ok([200, 201].includes(evRes.status()), await evRes.text());
    const event = (await evRes.json()).event;
    const tier = event.tiers[0];

    const planRes = await org.request.post(`${BASE_URL}/api/organiser/exclusive-access`, {
      data: {
        organizationId: ORG_ID,
        name: `P2M Circle ${MODE} ${RUN}`,
        description: "P2M pass",
        priceInr: 10,
        durationDays: 30,
        capacity: 10,
        perks: ["Priority entry"],
        privateInviteUrl: "https://chat.whatsapp.com/p2m-e2e",
        status: "PUBLISHED"
      }
    });
    assert.equal(planRes.status(), 201, await planRes.text());
    planId = (await planRes.json()).plan.id;

    const buyerCtx = await newContext(browser, {
      viewport: { width: 360, height: 800 },
      isMobile: true,
      hasTouch: true,
      userAgent: ANDROID_CHROME_UA
    });
    const buyerSeedPage = await buyerCtx.newPage();
    await loginWithPhoneOtp(buyerSeedPage, BUYER);
    const signedIn = await buyerCtx.storageState();
    await buyerCtx.close();

    if (MODE === "off") {
      // Flag OFF: Android and Desktop keep existing checkout unchanged
      for (const vp of [
        { name: "android-off-360x800", opts: { viewport: { width: 360, height: 800 }, isMobile: true, hasTouch: true, userAgent: ANDROID_CHROME_UA, storageState: signedIn } },
        { name: "desktop-off-1440x900", opts: { viewport: { width: 1440, height: 900 }, storageState: signedIn } }
      ]) {
        const ctx = await newContext(browser, vp.opts);
        const page = await ctx.newPage();
        const b = await bookTicketsToPay(page, { baseUrl: BASE_URL, eventSlug: event.slug, tierId: tier.id, qty: 1, phone: BUYER });
        assert.equal(b.checkout.p2mIntent?.enabled, false);
        assert.equal(b.checkout.p2mIntent?.upiPayUri, null);
        assert.equal(await page.getByTestId("pay-p2m-intent-btn").count(), 0, `${vp.name}: no P2M intent button when flag OFF`);
        assert.equal(await page.getByTestId("pay-variant").getAttribute("data-variant"), "yano");
        await assertResponsive(page, "checkout-pay", vp.name, 1);
        await ctx.close();
        log(`${vp.name}: flag OFF preserves existing checkout unchanged`);
      }
      console.log(`\nPASS — ${checks} checks (mode ${MODE})`);
      return;
    }

    // 1. Android Portrait (360x800): full one-tap P2M intent flow + failure fallbacks
    {
      const where = "android-portrait-360x800";
      const ctx = await newContext(browser, {
        viewport: { width: 360, height: 800 },
        isMobile: true,
        hasTouch: true,
        userAgent: ANDROID_CHROME_UA,
        storageState: signedIn
      });
      const page = await ctx.newPage();
      const navs = await captureNavigations(page);
      const b = await bookTicketsToPay(page, { baseUrl: BASE_URL, eventSlug: event.slug, tierId: tier.id, qty: 1, phone: BUYER });
      assert.equal(
        await page.getByTestId("pay-variant").getAttribute("data-variant"),
        MODE === "onetap" ? "one-tap-upi" : "p2m-intent"
      );
      assert.match(await page.getByTestId("pay-hold-timer").innerText(), /^0[45]:\d\d$/, `${where}: 5-min hold timer`);

      const btn = page.getByTestId("pay-p2m-intent-btn");
      assert.equal((await btn.innerText()).trim(), "Pay with UPI");
      if (MODE === "onetap") {
        await page.getByTestId("pay-payee-only-details").waitFor({ timeout: 5000 });
        assert.equal((await page.getByTestId("pay-one-tap-upi-id-value").innerText()).trim(), UPI_ID);
        assert.equal(
          amountTextOf((await page.getByTestId("pay-one-tap-amount-value").innerText()).trim()),
          b.checkout.amountInr.toFixed(2)
        );
        assert.match(await page.getByTestId("pay-payee-only-warning").innerText(), /Enter .* manually/i);
      }
      await assertResponsive(page, "checkout-pay", where, 1);
      await page.screenshot({ path: path.join(SHOTS, "android-portrait-p2m-pay.png"), fullPage: true });

      // Tap Pay with UPI -> enters launching state, prevents duplicate tap, emits intent://pay?...
      await btn.click();
      assert.equal((await btn.innerText()).trim(), "Opening your UPI app…");
      assert.equal(await btn.isDisabled(), true, `${where}: button disabled during launch to stop duplicate taps`);
      await page.waitForTimeout(400);

      const intent = navs.find((u) => u.startsWith("intent://pay?"));
      assert.ok(intent, `${where}: navigated to intent://pay?... (${JSON.stringify(navs)})`);
      const { params, extras } = parseIntentParams(intent);
      assert.equal(params.pa, UPI_ID);
      if (MODE === "onetap") {
        assert.deepEqual(Object.keys(params), ["pa"], "payee-only one-tap UPI must emit only pa");
        for (const forbidden of ["am", "pn", "cu", "tn", "mc", "tr", "mode", "purpose"]) {
          assert.equal(forbidden in params, false, `payee-only one-tap UPI must omit ${forbidden}`);
        }
        assert.doesNotMatch(intent, /=&|&(?=#)/, "no empty query parameters");
      } else {
        assert.equal(params.pn, PAYEE);
        assert.equal(params.am, b.checkout.amountInr.toFixed(2));
        assert.equal(params.cu, "INR");
        assert.equal(params.tn, `NIGHTLIFEZ ${b.referenceCode}`);
        assert.equal(params.mc, "7922");
        assert.equal(params.tr, b.referenceCode);
        assert.equal(params.mode, "04");
        assert.equal(params.purpose, "00");
      }
      assert.ok(extras.includes("scheme=upi;"), "uses scheme=upi");
      assert.equal(extras.includes("package="), false, "no package pinning (system chooser)");
      assert.ok(extras.includes(`S.browser_fallback_url=${encodeURIComponent(`${page.url().split("#")[0]}#upi-app-unavailable`)}`));
      log(`${where}: tap launched P2M intent://pay with exact merchant VPA, MCC, tr, am, mode=04 & fallback`);

      // Blocked-launch timeout fallback (if browser stays visible > 2.2s)
      await page.waitForTimeout(2300);
      await page.getByTestId("pay-p2m-fallback-alert").waitFor({ timeout: 3000 });
      assert.equal(await btn.isDisabled(), false, `${where}: button re-enabled after blocked-launch fallback`);
      log(`${where}: blocked-launch timeout reveals manual UPI ID & QR fallback`);

      // Simulate #upi-app-unavailable fallback from Chrome
      await page.evaluate(() => {
        window.location.hash = "upi-app-unavailable";
      });
      await page.getByTestId("pay-p2m-fallback-alert").waitFor({ timeout: 3000 });
      assert.match(await page.getByTestId("pay-p2m-fallback-alert").innerText(), /No UPI app was detected/i);
      log(`${where}: #upi-app-unavailable hash triggers no-UPI-app fallback`);

      // Simulate app switch & return without paying -> NEVER auto-confirms
      await btn.click();
      await setVisibility(page, "hidden");
      await setVisibility(page, "visible");
      await page.getByTestId("pay-return-prompt").waitFor({ timeout: 3000 });
      const stillPay = await checkoutView(page, BASE_URL, "ticket", b.bookingId);
      assert.equal(stillPay.checkout.state, "PAY", `${where}: returning from UPI app never confirms payment`);
      assert.equal(stillPay.checkout.tickets.length, 0);
      log(`${where}: app return keeps state PAY and 0 tickets`);

      // Buyer submits "I've paid" -> WAITING ("Payment submitted — awaiting organiser verification")
      await page.getByTestId("pay-ive-paid").click();
      await assertResponsive(page, "checkout-pay", `${where} (paid-form)`, 1);
      await page.getByTestId("paid-payer-name").fill("Asha Android");
      await page.getByTestId("paid-utr").fill(`63409480${String(Date.now()).slice(-4)}`);
      await page.getByTestId("paid-submit").click();
      await page.getByTestId("checkout-waiting").waitFor({ timeout: 20000 });
      assert.match(
        await page.getByTestId("checkout-waiting").innerText(),
        /Payment submitted — awaiting organiser verification/
      );
      await assertResponsive(page, "checkout-waiting", where, 0);
      const waitingState = await checkoutView(page, BASE_URL, "ticket", b.bookingId);
      assert.equal(waitingState.checkout.state, "WAITING");
      assert.equal(waitingState.checkout.tickets.length, 0);
      log(`${where}: I've paid displays "Payment submitted — awaiting organiser verification" with 0 tickets`);

      // Organiser verifies -> single ticket QR issued
      await organiserConfirm(org, BASE_URL, b.referenceCode);
      await page.getByTestId("checkout-confirmed").waitFor({ timeout: 20000 });
      const done = await checkoutView(page, BASE_URL, "ticket", b.bookingId);
      assert.equal(done.checkout.state, "CONFIRMED");
      assert.equal(done.checkout.tickets.length, 1);
      assert.equal(await decodeQr(page.getByTestId("ticket-qr").first()), done.checkout.tickets[0].qrToken);
      log(`${where}: organiser bank-credit verification issues exactly 1 ticket QR`);
      await ctx.close();
    }

    // 2. Android Landscape (844x390): intent action visible & responsive
    {
      const where = "android-landscape-844x390";
      const ctx = await newContext(browser, {
        viewport: { width: 844, height: 390 },
        isMobile: true,
        hasTouch: true,
        userAgent: ANDROID_CHROME_UA,
        storageState: signedIn
      });
      const page = await ctx.newPage();
      await bookTicketsToPay(page, { baseUrl: BASE_URL, eventSlug: event.slug, tierId: tier.id, qty: 1, phone: BUYER });
      assert.equal(await page.getByTestId("pay-p2m-intent-btn").isVisible(), true);
      await assertResponsive(page, "checkout-pay", where, 1);
      await ctx.close();
      log(`${where}: P2M intent CTA visible & responsive`);
    }

    // 3. Android In-App WebView: unsupported browser notice + manual fallback
    {
      const where = "android-webview-360x800";
      const ctx = await newContext(browser, {
        viewport: { width: 360, height: 800 },
        isMobile: true,
        hasTouch: true,
        userAgent: ANDROID_WEBVIEW_UA,
        storageState: signedIn
      });
      const page = await ctx.newPage();
      const b = await bookTicketsToPay(page, { baseUrl: BASE_URL, eventSlug: event.slug, tierId: tier.id, qty: 1, phone: BUYER });
      assert.equal(b.checkout.p2mIntent?.ineligibleReason, "UNSUPPORTED_BROWSER");
      assert.equal(await page.getByTestId("pay-p2m-intent-btn").count(), 0);
      assert.equal(await page.getByTestId("pay-p2m-unsupported-browser").isVisible(), true);
      await assertResponsive(page, "checkout-pay", where, 1);
      await ctx.close();
      log(`${where}: in-app WebView falls back safely with unsupported-browser banner`);
    }

    // 4. iPad/iOS (820x1180) & Desktop (1440x900): ineligible, desktop QR preserved
    {
      const ipadCtx = await newContext(browser, {
        viewport: { width: 820, height: 1180 },
        isMobile: true,
        hasTouch: true,
        userAgent: IPAD_UA,
        storageState: signedIn
      });
      const ipad = await ipadCtx.newPage();
      const ib = await bookTicketsToPay(ipad, { baseUrl: BASE_URL, eventSlug: event.slug, tierId: tier.id, qty: 1, phone: BUYER });
      assert.equal(ib.checkout.p2mIntent?.ineligibleReason, "UNSUPPORTED_DEVICE");
      assert.equal(await ipad.getByTestId("pay-p2m-intent-btn").count(), 0);
      await assertResponsive(ipad, "checkout-pay", "ipad-820x1180", 1);
      await ipadCtx.close();
      log("ipad-820x1180: falls back cleanly without Android P2M intent CTA");

      const deskCtx = await newContext(browser, { viewport: { width: 1440, height: 900 }, storageState: signedIn });
      const desk = await deskCtx.newPage();
      const db = await bookTicketsToPay(desk, { baseUrl: BASE_URL, eventSlug: event.slug, tierId: tier.id, qty: 1, phone: BUYER });
      assert.equal(db.checkout.p2mIntent?.ineligibleReason, "UNSUPPORTED_DEVICE");
      assert.equal(await desk.getByTestId("pay-p2m-intent-btn").count(), 0);
      assert.equal(await desk.getByTestId("pay-qr").isVisible(), true);
      assert.equal(amountTextOf(await decodeQr(desk.getByTestId("pay-qr")).then((u) => /am=([0-9.]+)/.exec(u)[1])), db.checkout.amountInr.toFixed(2));
      await deskCtx.close();
      log("desktop-1440x900: desktop QR experience preserved unchanged");
    }

    // 5. Exclusive Access pass on Android with flag ON
    {
      const ctx = await newContext(browser, {
        viewport: { width: 360, height: 800 },
        isMobile: true,
        hasTouch: true,
        userAgent: ANDROID_CHROME_UA,
        storageState: signedIn
      });
      const page = await ctx.newPage();
      const p = await joinPassToPay(page, { baseUrl: BASE_URL, planId, phone: BUYER });
      assert.equal(await page.getByTestId("pay-p2m-intent-btn").isVisible(), true);
      await page.getByTestId("pay-ive-paid").click();
      await page.getByTestId("paid-payer-name").fill("Pass Buyer");
      await page.getByTestId("paid-submit").click();
      await page.getByTestId("checkout-waiting").waitFor({ timeout: 20000 });
      await organiserConfirm(org, BASE_URL, p.referenceCode);
      await page.getByTestId("checkout-confirmed").waitFor({ timeout: 20000 });
      await ctx.close();
      log("android-360x800 pass: Exclusive Access P2M intent checkout → verify → pass active");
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
  console.log(`\nPASS — ${checks} checks (mode ${MODE}). Screenshots: ${SHOTS}`);
}

main().catch((err) => {
  console.error("\nFAIL:", err);
  process.exit(1);
});
