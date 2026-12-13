import assert from "node:assert/strict";
import { bookTicketsToPay, checkoutView, passOtpGate } from "./checkout-e2e-helpers.mjs";
import { launchOptionalCrossBrowser, launchPortableChromium } from "./e2e-browser.mjs";

const BASE_URL = process.env.E2E_BASE_URL ?? "http://127.0.0.1:3000";

async function runPhase2to11E2E() {
  const browser = await launchPortableChromium();

  try {
    // 1. Consumer nav check (no "For Organisers", lowercase nightlifez, Exclusive Access tab)
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    await page.goto(BASE_URL, { waitUntil: "networkidle" });

    const navText = await page.locator("header").innerText();
    const primaryNavText = await page.getByTestId("consumer-primary-nav").innerText();
    assert.equal(navText.includes("For Organisers"), false, "Consumer domain must NOT show For Organisers tab");
    assert.ok(navText.toLowerCase().includes("nightlifez"), "Brand wordmark must show lowercase nightlifez");
    assert.ok(primaryNavText.includes("Exclusive Access"), "Primary nav must include Exclusive Access link");
    assert.equal(primaryNavText.includes("Tickets"), false, "Secondary nav must NOT duplicate Tickets tab");
    assert.equal(primaryNavText.includes("Profile"), false, "Secondary nav must NOT duplicate Profile tab");

    // 2. Phone-only checkout WITHOUT Name/Email (desktop retains QR when Direct UPI or confirms sandbox)
    // The linear checkout never asks for a name or email: the verified phone is the identity.
    await page.goto(`${BASE_URL}/events/solstice-soundwave-bengaluru-2026/book`, { waitUntil: "networkidle" });
    await page.getByTestId("ticket-picker").waitFor({ timeout: 10000 });
    assert.equal(await page.getByTestId("ticket-picker").locator('input[type="email"], input[autocomplete="name"]').count(), 0, "no name/email fields");
    if (await page.getByTestId("picker-continue").isEnabled()) {
      await page.getByTestId("picker-continue").click();
      await passOtpGate(page, "checkout-otp", "+919876500001");
      await page.getByTestId("checkout-pay").waitFor({ timeout: 10000 });
    } else {
      // Organiser has no Direct UPI here: Continue stays off; sign in for the wallet step below.
      await page.getByTestId("picker-unavailable").waitFor({ timeout: 5000 });
      await page.goto(`${BASE_URL}/account`, { waitUntil: "networkidle" });
      await page.locator("#nlz-phone-input").fill("+919876500001");
      await page.getByRole("button", { name: "Continue", exact: true }).click();
      const otp = await page.getByTestId("preview-synthetic-otp").innerText();
      await page.locator("#nlz-otp-input").fill(otp.trim());
      await page.getByRole("button", { name: "Verify & Continue", exact: true }).click();
      await page.getByText(/Sign Out/i).waitFor({ timeout: 10000 });
    }

    // 3. Exclusive Access discovery (no duplicate wallet) + dedicated wallet route
    await page.goto(`${BASE_URL}/exclusive-access`, { waitUntil: "networkidle" });
    await page.getByRole("heading", { name: "Exclusive Access" }).waitFor({ timeout: 8000 });
    assert.equal(await page.getByTestId("my-exclusive-access-wallet").count(), 0, "Discovery page must not render duplicate wallet");
    await page.goto(`${BASE_URL}/exclusive-access/wallet`, { waitUntil: "networkidle" });
    await page.getByTestId("my-exclusive-access-wallet").waitFor({ timeout: 5000 });

    // 4. Creator Public Self-Onboarding (/promoter/apply)
    await page.goto(`${BASE_URL}/promoter/apply`, { waitUntil: "networkidle" });
    await page.getByText(/Apply as a Creator/i).waitFor({ timeout: 8000 });

    // 5. Demo Banner, Readiness & Reset Protection Check (when E2E runs with NIGHTLIFEZ_DEMO_MODE=true)
    const demoBannerCount = await page.getByTestId("demo-environment-banner").count();
    if (demoBannerCount > 0) {
      const readyRes = await page.request.get(`${BASE_URL}/api/ready`);
      assert.equal(readyRes.status(), 200);
      const readyJson = await readyRes.json();
      assert.equal(readyJson.demoMode, true);
      assert.equal(readyJson.database, "postgres-connected");
      assert.equal(readyJson.demo?.personasCount, 7);

      // Anonymous public call to /api/demo/reset must fail closed
      const anonContext = await browser.newContext();
      const anonReset = await anonContext.request.post(`${BASE_URL}/api/demo/reset`, {
        data: { scope: "all" }
      });
      assert.equal(anonReset.status(), 401, "Anonymous global demo reset must be rejected");
      await anonContext.close();

      await page.getByTestId("demo-persona-select").selectOption("usr-checkin-staff");
      await page.getByTestId("demo-persona-switch-btn").click();
      await page.waitForTimeout(800);
      const demoSwitchCheck = await page.request.get(`${BASE_URL}/api/demo/status`);
      const statusJson = await demoSwitchCheck.json();
      assert.equal(statusJson.demoMode, true);
      assert.equal(statusJson.personasCount, 7);

      // Signed-in non-admin demo user cannot wipe full database
      const fullResetAttempt = await page.request.post(`${BASE_URL}/api/demo/reset`, {
        data: { scope: "all" }
      });
      assert.equal(fullResetAttempt.status(), 403, "Non-admin persona cannot trigger global demo wipe");

      // Self-scoped reset succeeds
      const selfResetAttempt = await page.request.post(`${BASE_URL}/api/demo/reset`, {
        data: { scope: "self" }
      });
      assert.equal(selfResetAttempt.status(), 200);
    }

    // 6. Staff Scanner Check (login as checkin staff Kiran Das via /account)
    await context.clearCookies();
    await page.goto(`${BASE_URL}/account`, { waitUntil: "networkidle" });
    await page.locator("#nlz-phone-input").fill("9876500007"); // Kiran Das (checkin_staff)
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    const staffOtp = await page.getByTestId("preview-synthetic-otp").innerText();
    await page.locator("#nlz-otp-input").fill(staffOtp.trim());
    await page.getByRole("button", { name: "Verify & Continue", exact: true }).click();
    await page.getByRole("button", { name: "Sign Out", exact: true }).waitFor({ timeout: 8000 });
    await page.locator("main").getByText(/Kiran/i).first().waitFor({ timeout: 8000 });

    await page.goto(`${BASE_URL}/staff`, { waitUntil: "networkidle" });
    await page.getByTestId("staff-attendance-summary").waitFor({ timeout: 8000 });
    await page.getByTestId("toggle-camera-scanner").waitFor({ timeout: 5000 });

    // 7. Organiser Analytics 15 charts check (login as organiser owner)
    await page.goto(`${BASE_URL}/account`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Sign Out" }).click();
    await page.locator("#nlz-phone-input").fill("9876500005");
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    const orgOtp = await page.getByTestId("preview-synthetic-otp").innerText();
    await page.locator("#nlz-otp-input").fill(orgOtp.trim());
    await page.getByRole("button", { name: "Verify & Continue", exact: true }).click();
    await page.getByRole("button", { name: "Sign Out", exact: true }).waitFor({ timeout: 8000 });
    await page.locator("main").getByText(/Meera Nair/i).first().waitFor({ timeout: 8000 });

    await page.goto(`${BASE_URL}/organiser`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: /analytics & reports/i }).click();
    await page.getByTestId("organiser-analytics-panel").waitFor({ timeout: 8000 });
    await page.getByTestId("analytics-export-csv").waitFor({ timeout: 5000 });

    // 8. Android Mobile UA check: verify Direct UPI QR is HIDDEN and UPI Intent is shown!
    // Enable Direct UPI first cleanly on organiser payments tab
    await page.getByRole("button", { name: /^payments$/i }).click();
    await page.getByLabel(/Enable Direct UPI Payments at Checkout/i).check();
    await page.getByLabel(/UPI ID \(VPA\)/i).fill("e2emobile@okaxis");
    await page.getByLabel(/Payee Display Name/i).fill("NIGHTLIFEZ Mobile QA");
    await page.getByRole("button", { name: /Save Payment Settings/i }).click();
    await page.getByText(/Direct UPI settings saved/i).waitFor({ timeout: 8000 });

    const androidCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Mobile Safari/537.36"
    });
    const androidPage = await androidCtx.newPage();
    const booked = await bookTicketsToPay(androidPage, {
      baseUrl: BASE_URL,
      eventSlug: "solstice-soundwave-bengaluru-2026",
      qty: 1,
      phone: "+919876500001"
    });
    // Phone: Android uses 5-step Guided Manual UPI Wizard; no upi:// or intent:// links.
    await androidPage.getByTestId("android-upi-wizard").waitFor({ timeout: 5000 });
    assert.equal(await androidPage.getByTestId("pay-qr").isVisible(), false, "Large QR hidden on mobile");
    assert.equal(await androidPage.locator('a[href^="upi:"], a[href^="intent:"]').count(), 0, "Android checkout must NOT render a upi:// or intent:// link");
    await androidPage.getByTestId("wizard-copy-upi-btn").waitFor({ timeout: 5000 });
    await androidPage.getByTestId("wizard-continue-btn").click(); // Step 2: Open app
    await androidPage.getByTestId("wizard-open-app-instructions").waitFor({ timeout: 5000 });
    await androidPage.getByTestId("wizard-continue-btn").click(); // Step 3: Copy amount
    await androidPage.getByTestId("wizard-copy-amount-btn").waitFor({ timeout: 5000 });
    await androidPage.getByTestId("wizard-continue-btn").click(); // Step 4: Verify & pay
    await androidPage.getByTestId("pay-steps").waitFor({ timeout: 5000 });
    // Leaving for a UPI app and coming back never confirms anything.
    await androidPage.evaluate(() => window.dispatchEvent(new Event("focus")));
    assert.equal((await checkoutView(androidPage, BASE_URL, "ticket", booked.bookingId)).checkout.state, "PAY", "Returning to the page must stay unpaid");
    await androidPage.getByTestId("pay-qr-toggle").click();
    await androidPage.getByTestId("pay-qr-mobile").waitFor({ timeout: 3000 });
    await androidCtx.close();

    // Disable Direct UPI back cleanly
    await page.getByLabel(/Enable Direct UPI Payments at Checkout/i).uncheck();
    await page.getByRole("button", { name: /Save Payment Settings/i }).click();
    await page.getByText(/Direct UPI settings saved/i).waitFor({ timeout: 8000 });

    await context.close();

    // 9. Cross-browser smoke checks on Firefox & WebKit (if installed on host)
    for (const [name, kind] of [["Firefox", "firefox"], ["WebKit", "webkit"]]) {
      const b = await launchOptionalCrossBrowser(kind);
      if (!b) {
        console.log(`${name} binary not matching Playwright revision on host; skipped gracefully.`);
        continue;
      }
      try {
        const ctx = await b.newContext({ viewport: { width: 1280, height: 800 } });
        const p = await ctx.newPage();
        await p.goto(BASE_URL, { waitUntil: "domcontentloaded" });
        const title = await p.title();
        assert.ok(title.toLowerCase().includes("nightlifez"), `${name} title must include nightlifez`);
        await p.goto(`${BASE_URL}/exclusive-access`, { waitUntil: "domcontentloaded" });
        await p.getByRole("heading", { name: "Exclusive Access" }).waitFor({ timeout: 8000 });
        await ctx.close();
        console.log(`${name} cross-browser smoke check passed.`);
      } finally {
        await b.close();
      }
    }

    console.log("Phase 2-11 comprehensive E2E (Desktop, Android Mobile Direct UPI copy-first, Firefox, WebKit) PASSED.");
  } finally {
    await browser.close();
  }
}

runPhase2to11E2E().catch((err) => {
  console.error(err);
  process.exit(1);
});
