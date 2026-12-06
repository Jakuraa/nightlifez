/**
 * Android UPI app launch (no gateway) — e2e across phone, landscape phone, touch tablet,
 * iPhone and desktop.
 *
 *   E2E_BASE_URL=http://127.0.0.1:3100 node tests/e2e-upi-app-launch.mjs
 *
 * Optional: E2E_SCREENSHOT_DIR, E2E_VERCEL_BYPASS (Preview protection bypass secret).
 *
 * Asserts:
 *  - the "Pay ₹X with" app grid shows only on Android (360×800, 844×390, 820×1180 with an
 *    Android UA); an iPhone UA and desktop (1440×900, mouse) show no grid
 *  - tapping an app button copies the exact UPI ID and requests a navigation to
 *    intent://…;package=<app>;end (captured through CDP, not followed) with no payment data
 *  - coming back to the tab (visibilitychange hidden → visible) focuses the UTR field
 *  - 0 upi:/tez:/phonepe:/paytmmp:/gpay: anchors; no horizontal scroll at 360px; tap targets >= 44px
 *  - UTR submit → AWAITING_ORGANISER_VERIFICATION with 0 tickets
 *
 * Teardown restores the organiser's payment profile and archives the pass plan it created.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchPortableChromium } from "./e2e-browser.mjs";

const BASE_URL = (process.env.E2E_BASE_URL || "http://127.0.0.1:3100").replace(/\/$/, "");
const SHOTS = process.env.E2E_SCREENSHOT_DIR || path.join(os.tmpdir(), "nlz-upi-app-launch-e2e");
const BYPASS = process.env.E2E_VERCEL_BYPASS?.trim();
const EVENT_SLUG = process.env.E2E_EVENT_SLUG || "solstice-soundwave-bengaluru-2026";
const ORG_ID = "org-nightlifez-originals";
const RUN = Date.now().toString(36).toUpperCase();
const UPI_ID = "nightlifez.applaunch@okicici";
const PAYEE = "Nightlifez Originals";
fs.mkdirSync(SHOTS, { recursive: true });

const PACKAGES = {
  gpay: "com.google.android.apps.nbu.paisa.user",
  phonepe: "com.phonepe.app",
  paytm: "net.one97.paytm",
  bhim: "in.org.npci.upiapp"
};
const LABELS = { gpay: "Google Pay", phonepe: "PhonePe", paytm: "Paytm", bhim: "BHIM" };
const launchUrl = (app) =>
  `intent://#Intent;action=android.intent.action.MAIN;category=android.intent.category.LAUNCHER;package=${PACKAGES[app]};end`;

const ANDROID_PHONE_UA =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36";
const ANDROID_TABLET_UA =
  "Mozilla/5.0 (Linux; Android 13; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";
const IPHONE_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";

const VIEWPORTS = {
  phone: { viewport: { width: 360, height: 800 }, isMobile: true, hasTouch: true, userAgent: ANDROID_PHONE_UA },
  landscape: { viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true, userAgent: ANDROID_PHONE_UA },
  tablet: { viewport: { width: 820, height: 1180 }, isMobile: true, hasTouch: true, userAgent: ANDROID_TABLET_UA },
  iphone: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: IPHONE_UA },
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

/**
 * Records every navigation the page requests (window.location.assign included) through CDP,
 * without following it: Chromium has no handler for intent:// on desktop, so the page stays.
 * Chromium's "Failed to launch 'intent://…'" console error is captured as a second signal.
 */
async function recordNavigations(page) {
  const urls = [];
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Page.enable");
  cdp.on("Page.frameRequestedNavigation", (e) => urls.push(e.url));
  page.on("console", (m) => {
    const hit = /'(intent:\/\/[^']+)'/.exec(m.text());
    if (hit) urls.push(hit[1]);
  });
  return urls;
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

async function assertNoUpiIntentLinks(page, where) {
  const n = await page
    .locator(
      ['a[href^="upi:" i]', 'a[href^="tez:" i]', 'a[href^="phonepe:" i]', 'a[href^="paytmmp:" i]', 'a[href^="gpay:" i]', 'a[href^="intent:" i]', 'a[href*="upi/pay"]', 'form[action^="upi:" i]'].join(", ")
    )
    .count();
  assert.equal(n, 0, `${where}: no UPI app / intent anchors`);
}

async function assertNoHorizontalScroll(page, where) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  assert.equal(overflow, false, `${where}: page must not scroll horizontally`);
}

async function assertTapTargets(page, prefix, where) {
  const small = await page.evaluate((p) => {
    const panel = document.querySelector(`[data-testid="${p}-payment-panel"]`);
    if (!panel) return ["panel missing"];
    const out = [];
    for (const el of panel.querySelectorAll("button, a[href], input, select, textarea, summary")) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) continue;
      if (r.height < 44 || r.width < 44) {
        out.push(`${el.tagName.toLowerCase()}[${el.getAttribute("data-testid") ?? el.textContent?.trim().slice(0, 30)}] ${Math.round(r.width)}×${Math.round(r.height)}`);
      }
    }
    return out;
  }, prefix);
  assert.deepEqual(small, [], `${where}: tap targets under 44px`);
}

/** Grid present with 4 app buttons (>= 48px), the exact amount, and the payee hint. */
async function assertAppGrid(page, prefix, amountDisplay, where) {
  await page.getByTestId(`${prefix}-app-launch`).waitFor({ timeout: 10000 });
  assert.equal((await page.getByTestId(`${prefix}-app-launch-heading`).innerText()).trim(), `Pay ${amountDisplay} with`, `${where}: heading carries the exact amount`);
  for (const app of Object.keys(PACKAGES)) {
    const btn = page.getByTestId(`${prefix}-app-launch-${app}`);
    assert.equal((await btn.innerText()).trim(), LABELS[app]);
    assert.equal(await btn.evaluate((el) => el.tagName), "BUTTON", `${where}: ${app} is a button, not a link`);
    const box = await btn.boundingBox();
    assert.ok(box && box.height >= 48, `${where}: ${app} button is >= 48px tall (got ${box?.height})`);
  }
  assert.match(await page.getByTestId(`${prefix}-other-app-heading`).innerText(), /Other UPI app\? Copy the details/);
  assert.equal(await page.getByTestId(`${prefix}-primary-copy-btn`).isVisible(), true, `${where}: copy fallback kept`);
  assert.equal(await page.getByTestId(`${prefix}-mobile-qr-toggle`).isVisible(), true, `${where}: QR toggle kept`);
  assert.match(await page.getByTestId(`${prefix}-payee-name-hint`).innerText(), /account holder's name/);
}

/** Tap an app: exact UPI ID on the clipboard, a captured intent:// launch, the one-line hint. */
async function tapAppAndReturn(page, prefix, app, navs, amountDisplay, where) {
  await page.evaluate(() => navigator.clipboard.writeText("stale"));
  navs.length = 0;
  await page.getByTestId(`${prefix}-app-launch-${app}`).click();
  await page.waitForFunction((p) => !!document.querySelector(`[data-testid="${p}-app-launch-hint"]`), prefix);
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), UPI_ID, `${where}: clipboard holds the exact UPI ID`);
  const launched = navs.filter((u) => u.startsWith("intent:"));
  assert.ok(launched.length >= 1, `${where}: an intent:// navigation was requested (saw ${JSON.stringify(navs)})`);
  assert.equal(launched[0], launchUrl(app), `${where}: launcher intent for ${app}`);
  assert.doesNotMatch(launched[0], /upi:|tez:|phonepe:|paytmmp:|gpay:|scheme=|pa=|am=|@/i, `${where}: no payment data in the launch URL`);
  assert.ok(navs.every((u) => !/^(upi|tez|phonepe|paytmmp|gpay):/i.test(u)), `${where}: no UPI scheme navigation`);
  assert.equal(new URL(page.url()).origin, new URL(BASE_URL).origin, `${where}: page stays on NIGHTLIFEZ`);
  assert.equal(
    (await page.getByTestId(`${prefix}-app-launch-hint`).innerText()).trim(),
    `UPI ID copied. In ${LABELS[app]}: tap Pay UPI ID → paste → enter ${amountDisplay} → pay.`
  );

  // Back from the UPI app: the tab goes hidden, then visible again.
  await page.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : undefined));
  assert.equal(await page.getByTestId(`${prefix}-utr-return-hint`).count(), 0, `${where}: no return hint before leaving`);
  await page.evaluate(() => {
    const setVis = (v) => Object.defineProperty(document, "visibilityState", { configurable: true, get: () => v });
    setVis("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    setVis("visible");
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await page.waitForFunction((p) => document.activeElement?.getAttribute("data-testid") === `${p}-utr-input`, prefix, { timeout: 5000 });
  assert.equal(
    (await page.getByTestId(`${prefix}-utr-return-hint`).innerText()).trim(),
    "Paid? Paste the 12-digit UPI transaction ID from your UPI app."
  );
  const input = page.getByTestId(`${prefix}-utr-input`);
  assert.equal(await input.getAttribute("inputmode"), "numeric");
  assert.equal(await input.getAttribute("autocomplete"), "off");
  assert.equal(await input.inputValue(), "", `${where}: nothing auto-filled from the clipboard`);
  assert.notEqual(
    await page.getByTestId(`${prefix}-payment-panel`).getAttribute("data-payment-status"),
    "AWAITING_ORGANISER_VERIFICATION",
    `${where}: returning never auto-submits`
  );
}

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
  return {
    reference: (await page.getByTestId("upi-ref-display").innerText()).trim(),
    amountDisplay: (await page.getByTestId("upi-amount-text").innerText()).trim()
  };
}

async function submitUtr(page, prefix, utr) {
  await page.getByTestId(`${prefix}-utr-input`).fill(utr);
  await page.getByTestId(`${prefix}-submit-utr-btn`).click();
  await page.getByTestId(`${prefix}-submit-message`).waitFor({ timeout: 15000 });
  await page.locator(`[data-testid="${prefix}-payment-panel"][data-payment-status="AWAITING_ORGANISER_VERIFICATION"]`).waitFor({ timeout: 15000 });
}

async function assertEventAwaitingNoTickets(page, reference, where) {
  const res = await page.request.get(`${BASE_URL}/api/bookings`);
  assert.equal(res.status(), 200);
  const b = (await res.json()).bookings.find((x) => x.referenceCode === reference);
  assert.ok(b, `${where}: booking ${reference} visible to its buyer`);
  assert.equal(b.status, "AWAITING_PAYMENT_VERIFICATION", `${where}: awaits organiser verification`);
  assert.equal(b.tickets?.length ?? 0, 0, `${where}: UTR submission issues NO tickets`);
}

/** Unique 12-digit UTR per call. */
let utrSeq = 0;
const utr12 = () => `${Date.now()}`.slice(-10) + String(++utrSeq).padStart(2, "0");

async function main() {
  const browser = await launchPortableChromium();
  let org = null;
  let originalProfile = null;
  let createdPlanId = null;
  try {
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
        name: `AppLaunch Circle ${RUN}`,
        description: "UPI app-launch e2e circle",
        priceInr: 999,
        durationDays: 30,
        perks: ["Priority entry"],
        privateInviteUrl: "https://chat.whatsapp.com/applaunch-e2e",
        status: "PUBLISHED"
      }
    });
    assert.equal(planRes.status(), 201, await planRes.text());
    const plan = (await planRes.json()).plan;
    createdPlanId = plan.id;
    log("organiser Direct UPI set; ₹999 pass plan created");

    // ── 360×800 Android phone: event tickets, Google Pay ─────────────────────────
    {
      const ctx = await newContext(browser, VIEWPORTS.phone);
      const page = await ctx.newPage();
      const navs = await recordNavigations(page);
      const where = "360×800 Android event";
      const evt = await bookEventToPanel(page, { name: "Android Buyer", email: `and.${RUN}@nightlifez.test`, phone: "+919876500001" });
      await assertAppGrid(page, "upi", evt.amountDisplay, where);
      await assertNoUpiIntentLinks(page, where);
      await assertNoHorizontalScroll(page, where);
      await assertTapTargets(page, "upi", where);
      await shot(page, "applaunch-01-android-360-grid");
      await tapAppAndReturn(page, "upi", "gpay", navs, evt.amountDisplay, where);
      await assertNoHorizontalScroll(page, `${where} (after launch)`);
      await assertTapTargets(page, "upi", `${where} (after launch)`);
      await shot(page, "applaunch-02-android-360-returned-utr-focused");
      await submitUtr(page, "upi", utr12());
      await assertEventAwaitingNoTickets(page, evt.reference, where);
      log(`${where} ${evt.reference} ${evt.amountDisplay}: grid shown; Google Pay tap → UPI ID copied + intent://…package=${PACKAGES.gpay};end (not followed); return focuses UTR; submit → awaiting, 0 tickets`);
      await ctx.close();
    }

    // ── 844×390 Android landscape: event tickets, PhonePe ────────────────────────
    {
      const ctx = await newContext(browser, VIEWPORTS.landscape);
      const page = await ctx.newPage();
      const navs = await recordNavigations(page);
      const where = "844×390 Android landscape event";
      const evt = await bookEventToPanel(page, { name: "Landscape Buyer", email: `land.${RUN}@nightlifez.test`, phone: "+919876500012" });
      await assertAppGrid(page, "upi", evt.amountDisplay, where);
      assert.equal(await page.getByTestId("upi-desktop-layout").isVisible(), false, `${where}: no desktop QR layout`);
      await assertNoUpiIntentLinks(page, where);
      await assertNoHorizontalScroll(page, where);
      await assertTapTargets(page, "upi", where);
      await tapAppAndReturn(page, "upi", "phonepe", navs, evt.amountDisplay, where);
      await shot(page, "applaunch-03-android-landscape-844");
      await submitUtr(page, "upi", utr12());
      await assertEventAwaitingNoTickets(page, evt.reference, where);
      log(`${where} ${evt.reference}: PhonePe tap → intent://…package=${PACKAGES.phonepe};end; return focuses UTR; submit → awaiting, 0 tickets`);
      await ctx.close();
    }

    // ── 820×1180 Android tablet: Exclusive Access pass (MEM-), Paytm ─────────────
    {
      const ctx = await newContext(browser, VIEWPORTS.tablet);
      const page = await ctx.newPage();
      const navs = await recordNavigations(page);
      const where = "820×1180 Android tablet pass";
      await page.goto(`${BASE_URL}/exclusive-access`, { waitUntil: "load" }); await settle(page);
      await page.getByTestId(`join-plan-${plan.id}`).click();
      await page.getByTestId("exclusive-otp-phone-input").fill("+919876500003");
      await page.getByTestId("exclusive-otp-send-btn").click();
      await page.getByTestId("exclusive-otp-synthetic-otp").click();
      await page.getByTestId("exclusive-otp-verify-btn").click();
      await page.getByTestId("exclusive-upi-payment-panel").waitFor({ timeout: 15000 });
      const amountDisplay = (await page.getByTestId("exclusive-upi-amount-text").innerText()).trim();
      assert.equal(amountDisplay, "₹999.00");
      const passRef = (await page.getByTestId("exclusive-upi-ref-display").innerText()).trim();
      await assertAppGrid(page, "exclusive-upi", amountDisplay, where);
      await assertNoUpiIntentLinks(page, where);
      await assertNoHorizontalScroll(page, where);
      await assertTapTargets(page, "exclusive-upi", where);
      await tapAppAndReturn(page, "exclusive-upi", "paytm", navs, amountDisplay, where);
      await shot(page, "applaunch-04-android-tablet-820-pass");
      await submitUtr(page, "exclusive-upi", utr12());
      assert.equal(await page.getByTestId("exclusive-upi-payment-panel").getAttribute("data-payment-status"), "AWAITING_ORGANISER_VERIFICATION");
      log(`${where} ${passRef} ₹999.00: Paytm tap → intent://…package=${PACKAGES.paytm};end; return focuses UTR; submit → awaiting (pass not active)`);
      await ctx.close();
    }

    // ── 390×844 iPhone: no grid, copy flow unchanged ─────────────────────────────
    {
      const ctx = await newContext(browser, VIEWPORTS.iphone);
      const page = await ctx.newPage();
      const navs = await recordNavigations(page);
      const where = "390×844 iPhone event";
      const evt = await bookEventToPanel(page, { name: "iPhone Buyer", email: `ios.${RUN}@nightlifez.test`, phone: "+919876500001" });
      await page.getByTestId("upi-mobile-layout").waitFor();
      await page.waitForTimeout(500); // let the post-mount UA check run
      assert.equal(await page.getByTestId("upi-app-launch").count(), 0, `${where}: no app grid on iOS`);
      assert.equal((await page.getByTestId("upi-primary-copy-btn").innerText()).trim(), "Copy UPI ID & Amount");
      await page.getByTestId("upi-primary-copy-btn").click();
      assert.equal(await page.evaluate(() => navigator.clipboard.readText()), UPI_ID, `${where}: copy flow still works`);
      assert.equal(navs.filter((u) => u.startsWith("intent:")).length, 0, `${where}: no app launch`);
      await assertNoUpiIntentLinks(page, where);
      await assertTapTargets(page, "upi", where);
      await shot(page, "applaunch-05-iphone-no-grid");
      await submitUtr(page, "upi", utr12());
      await assertEventAwaitingNoTickets(page, evt.reference, where);
      log(`${where} ${evt.reference}: no app grid; copy flow works; submit → awaiting, 0 tickets`);
      await ctx.close();
    }

    // ── 1440×900 desktop with mouse: no grid, large QR ───────────────────────────
    {
      const ctx = await newContext(browser, VIEWPORTS.desktop);
      const page = await ctx.newPage();
      const where = "1440×900 desktop event";
      const evt = await bookEventToPanel(page, { name: "Desktop Buyer", email: `desk.${RUN}@nightlifez.test`, phone: "+919876500001" });
      await page.getByTestId("upi-desktop-layout").waitFor();
      await page.waitForTimeout(500);
      assert.equal(await page.getByTestId("upi-app-launch").count(), 0, `${where}: no app grid on desktop`);
      assert.equal(await page.getByTestId("upi-mobile-layout").isVisible(), false);
      await assertNoUpiIntentLinks(page, where);
      await shot(page, "applaunch-06-desktop-1440-no-grid");
      await submitUtr(page, "upi", utr12());
      await assertEventAwaitingNoTickets(page, evt.reference, where);
      log(`${where} ${evt.reference}: no app grid; large QR layout; submit → awaiting, 0 tickets`);
      await ctx.close();
    }

    // ── Organiser inbox shows where to find the UTR ──────────────────────────────
    await org.goto(`${BASE_URL}/organiser`, { waitUntil: "load" }); await settle(org);
    await org.getByRole("button", { name: /^payments$/i }).first().click();
    await org.getByTestId("payment-inbox").waitFor({ timeout: 15000 });
    await org.getByTestId("inbox-open").first().click();
    await org.getByTestId("payment-dialog").waitFor();
    assert.equal(
      (await org.getByTestId("dialog-utr-search-hint").innerText()).trim(),
      "Search this UTR in your bank or PhonePe Business app → Transactions. Transaction Reference = UTR."
    );
    await shot(org, "applaunch-07-organiser-dialog-utr-hint");
    log("organiser verify dialog shows the PhonePe Business Transaction Reference = UTR hint");

    console.log(`\nUPI app-launch E2E PASSED against ${BASE_URL} (${checks} checks). Screenshots: ${SHOTS}`);
  } catch (err) {
    let i = 0;
    for (const p of openPages) {
      if (p.isClosed()) continue;
      await p.screenshot({ path: path.join(SHOTS, `applaunch-failure-${++i}.png`), fullPage: true }).catch(() => {});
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
  console.error("UPI app-launch E2E FAILED:", err);
  process.exit(1);
});
