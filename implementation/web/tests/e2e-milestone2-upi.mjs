import assert from "node:assert/strict";
import jsQR from "jsqr";
import { PNG } from "pngjs";

const BASE_URL = process.env.E2E_BASE_URL || "http://127.0.0.1:3100";

async function loginWithPhoneOtp(page, phone) {
  await page.goto(`${BASE_URL}/account`, { waitUntil: "networkidle" });
  await page.locator("#nlz-phone-input").fill(phone);
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  const syntheticOtp = await page.getByTestId("preview-synthetic-otp").innerText();
  await page.locator("#nlz-otp-input").fill(syntheticOtp.trim());
  await page.getByRole("button", { name: "Verify & Continue", exact: true }).click();
  await page.getByText(/Sign Out/i).waitFor({ timeout: 10000 });
}

async function runDesktopFlow(browser) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();

  // 1. Organiser (Meera Nair) signs in and enables Direct UPI in /organiser -> payments tab
  await loginWithPhoneOtp(page, "9876500005");
  await page.goto(`${BASE_URL}/organiser`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: /^payments$/i }).click();
  await page.getByLabel(/Enable Direct UPI Payments at Checkout/i).check();
  await page.getByLabel(/UPI ID \(VPA\)/i).fill("nightlifez.org@okicici");
  await page.getByLabel(/Payee Display Name/i).fill("Nightlifez Events");
  await page.getByLabel(/Payment Instructions for Attendees/i).fill("Pay exact INR and include reference code.");
  await page.getByRole("button", { name: /Save Payment Settings/i }).click();
  await page.getByText(/Direct UPI settings saved/i).waitFor({ timeout: 10000 });

  // 2. Attendee books using Direct UPI on /events/solstice-soundwave-bengaluru-2026/book
  const attendeeContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const attPage = await attendeeContext.newPage();
  await attPage.goto(`${BASE_URL}/events/solstice-soundwave-bengaluru-2026/book`, { waitUntil: "networkidle" });

  await attPage.getByRole("button", { name: "1", exact: true }).click();
  await attPage.getByRole("button", { name: "Proceed", exact: true }).click();
  await attPage.getByPlaceholder("Asha Rao").fill("UPI E2E Attendee");
  await attPage.getByPlaceholder("asha@example.com").fill("upi.e2e@nightlifez.test");

  // Select Direct UPI payment option (defaults to ORGANISER_UPI when enabled)
  await attPage.getByLabel(/Payment Method/i).selectOption("ORGANISER_UPI");
  await attPage.getByTestId("booking-submit-btn").click();
  await attPage.getByTestId("checkout-otp-phone-input").fill("+919876500001");
  await attPage.getByTestId("checkout-otp-send-btn").click();
  await attPage.getByTestId("checkout-otp-synthetic-otp").click();
  await attPage.getByTestId("checkout-otp-verify-btn").click();

  // 3. Attendee sees the Phase 1 manual Direct UPI panel (copy controls + large QR,
  //    no upi:// intent link), NO issued tickets yet, submits the UTR.
  await attPage.getByTestId("direct-upi-panel").waitFor({ timeout: 10000 });
  await attPage.getByTestId("upi-copy-vpa-btn").waitFor({ timeout: 5000 });
  await attPage.getByTestId("upi-copy-amount-btn").waitFor({ timeout: 5000 });
  await attPage.getByTestId("upi-copy-ref-btn").waitFor({ timeout: 5000 });
  const qrImg = attPage.getByTestId("upi-qr-img");
  await qrImg.waitFor({ timeout: 5000 });
  assert.equal(await attPage.locator('a[href^="upi:"]').count(), 0, "Phase 1: no upi:// intent links in buyer UI");

  const qrSrc = await qrImg.getAttribute("src");
  assert.ok(qrSrc?.startsWith("data:image/png;base64,"), "Expected PNG data URL for genuine QR");
  const qrPng = PNG.sync.read(Buffer.from(qrSrc.replace(/^data:image\/png;base64,/, ""), "base64"));
  const decodedQr = jsQR(new Uint8ClampedArray(qrPng.data), qrPng.width, qrPng.height);
  assert.ok(decodedQr, "Expected rendered QR image to be decodable");
  assert.ok(decodedQr.data.startsWith("upi://pay?pa=nightlifez.org@okicici"), "QR must pay the organiser's UPI ID");

  assert.equal(await attPage.getByText(/Issued Digital QR Passes/i).count(), 0, "Tickets must not exist before verification");

  const refHeading = await attPage.locator("h2", { hasText: "Reference:" }).textContent();
  const referenceCode = refHeading?.replace("Reference:", "").trim();
  assert.ok(referenceCode, "Expected booking reference code");

  await attPage.getByTestId("upi-utr-input").fill("UTR412988776655");
  await attPage.getByTestId("upi-submit-utr-btn").click();
  await attPage.getByTestId("upi-submit-message").waitFor({ timeout: 10000 });
  assert.equal(await attPage.getByText(/Issued Digital QR Passes/i).count(), 0, "UTR claim must not auto-issue passes");

  // 4. Organiser verifies in the Direct UPI payment inbox (confirmation required)
  await page.reload({ waitUntil: "networkidle" });
  await page.getByRole("button", { name: /^payments$/i }).click();
  await page.getByTestId("inbox-search").fill("UTR412988776655");
  const row = page.locator(`[data-testid="inbox-row"][data-ref="${referenceCode}"]`);
  await row.waitFor({ timeout: 10000 });
  await row.getByTestId("inbox-open").click();
  const dialog = page.getByTestId("payment-dialog");
  assert.equal(await dialog.getByTestId("dialog-approve").isDisabled(), true, "approval needs bank-credit confirmation");
  await dialog.getByTestId("dialog-bank-confirm").check();
  await dialog.getByTestId("dialog-approve").click();
  await page.getByText(new RegExp(`Verified .* for ${referenceCode}`, "i")).waitFor({ timeout: 10000 });

  // 5. Unauthenticated ?email=, ?walletToken=, and x-wallet-token header must be rejected (401)
  const unauthRes = await fetch(
    `${BASE_URL}/api/bookings?email=${encodeURIComponent("upi.e2e@nightlifez.test")}`
  );
  assert.equal(unauthRes.status, 401, "Unauthenticated email-based wallet lookup must return 401");

  const queryTokenRes = await fetch(`${BASE_URL}/api/bookings?walletToken=fake.token`);
  assert.equal(queryTokenRes.status, 401, "Query-string walletToken fallback must be rejected");

  const headerTokenRes = await fetch(`${BASE_URL}/api/bookings`, {
    headers: { "x-wallet-token": "fake.token" }
  });
  assert.equal(headerTokenRes.status, 401, "x-wallet-token header fallback must be rejected");

  // Unverified wallet-recover without email provider fails closed (503) and never issues cookie
  const recoverRes = await fetch(`${BASE_URL}/api/bookings/wallet-recover`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ referenceCode, attendeeEmail: "upi.e2e@nightlifez.test" })
  });
  assert.equal(recoverRes.status, 503, "wallet-recover must fail closed when email provider is unconfigured");

  const walletHref = await attPage.getByTestId("view-wallet-link").getAttribute("href");
  assert.ok(walletHref?.startsWith("/bookings#walletToken="), "Expected fragment #walletToken= link for guest booking");
  await attPage.goto(`${BASE_URL}${walletHref}`, { waitUntil: "domcontentloaded" });
  await attPage.getByText(referenceCode).waitFor({ timeout: 10000 });
  await attPage.getByTestId(`booking-status-badge-${referenceCode}`).getByText("PAID / PAYMENT VERIFIED").waitFor({ timeout: 5000 });
  await attPage.getByTestId(`booking-payment-label-${referenceCode}`).getByText("Paid via Direct UPI").waitFor({ timeout: 5000 });
  assert.equal(await attPage.getByTestId(`booking-card-${referenceCode}`).getByText(/Sandbox total/i).count(), 0);

  // Verify walletToken was exchanged for HttpOnly cookie and stripped from browser URL
  assert.equal(attPage.url().includes("walletToken="), false, "walletToken must be removed from browser URL");

  // Reload /bookings without fragment/query params and verify guest wallet still loads
  await attPage.reload({ waitUntil: "domcontentloaded" });
  await attPage.getByText(referenceCode).waitFor({ timeout: 10000 });

  await attendeeContext.close();

  // Disable Direct UPI again so other baseline tests keep default demo checkout
  await page.getByLabel(/Enable Direct UPI Payments at Checkout/i).uncheck();
  await page.getByRole("button", { name: /Save Payment Settings/i }).click();
  await page.getByText(/Direct UPI settings saved/i).waitFor({ timeout: 10000 });

  // Mobile layout check reusing the authenticated organiser session
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: /^payments$/i }).click();
  await page.getByLabel(/Enable Direct UPI Payments at Checkout/i).waitFor({ timeout: 10000 });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  assert.equal(overflow, false, "Mobile /organiser payments tab must not overflow horizontally");
  await context.close();
}

import { launchPortableChromium } from "./e2e-browser.mjs";

const browser = await launchPortableChromium();
try {
  await runDesktopFlow(browser);
  console.log("Milestone 2 Direct UPI E2E passed (desktop + mobile)");
} finally {
  await browser.close();
}
