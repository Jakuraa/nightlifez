import assert from "node:assert/strict";
import { launchPortableChromium } from "./e2e-browser.mjs";

const BASE_URL = process.env.E2E_BASE_URL ?? "http://127.0.0.1:3000";
const DEMO_PASS = process.env.NIGHTLIFEZ_SANDBOX_DEMO_PASSWORD ?? "NightlifezDemo#2026";

const VIEWPORTS = [
  { width: 320, height: 568 },
  { width: 360, height: 640 },
  { width: 375, height: 812 },
  { width: 390, height: 844 },
  { width: 430, height: 932 },
  { width: 768, height: 1024 },
  { width: 1024, height: 768 },
  { width: 1280, height: 800 },
  { width: 1440, height: 900 }
];

async function run() {
  const browser = await launchPortableChromium();

  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();

    // 1. Attendee journey: Homepage -> Events -> Event Detail -> Book -> Hold -> Confirm
    await page.goto(BASE_URL, { waitUntil: "networkidle" });
    await page.getByText("NIGHTLIFEZ").first().waitFor();
    await page.getByRole("link", { name: "Events" }).first().click();
    await page.waitForURL("**/events**");

    await page.getByText("Solstice Soundwave | Bengaluru").first().click();
    await page.waitForURL("**/events/solstice-soundwave-bengaluru-2026");

    await page.getByRole("link", { name: "Book tickets" }).first().click();
    await page.waitForURL("**/events/solstice-soundwave-bengaluru-2026/book");

    // Linear checkout picker (step 2): tier, quantity, live stock and the server total.
    // There is no demo-sandbox checkout any more; holds are created only for Direct UPI
    // (covered by e2e-linear-checkout.mjs), so here the organiser has no UPI set up.
    await page.getByTestId("ticket-picker").waitFor({ timeout: 10000 });
    await page.getByTestId("picker-qty-plus").click();
    assert.equal((await page.getByTestId("picker-qty").innerText()).trim(), "2");
    await page.waitForFunction(() => /₹/.test(document.querySelector('[data-testid="picker-total"]')?.textContent ?? ""), null, { timeout: 10000 });
    const unavailable = await page.getByTestId("picker-unavailable").isVisible().catch(() => false);
    assert.equal(await page.getByTestId("picker-continue").isDisabled(), unavailable, "Continue is disabled only when payment is not set up");
    console.log("E2E attendee ticket picker passed.");

    // 2. Organiser portal phone-first OTP sign-in & verification
    await context.clearCookies();
    await page.goto(`${BASE_URL}/account`, { waitUntil: "networkidle" });
    await page.locator("#nlz-phone-input").fill("9876500005");
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    const syntheticOtp = await page.getByTestId("preview-synthetic-otp").innerText();
    await page.locator("#nlz-otp-input").fill(syntheticOtp.trim());
    await page.getByRole("button", { name: "Verify & Continue", exact: true }).click();
    await page.getByText(/Meera Nair/i).waitFor({ timeout: 8000 });

    await page.goto(`${BASE_URL}/organiser`, { waitUntil: "networkidle" });
    await page.getByText(/Organiser Operations Console/i).waitFor({ timeout: 8000 });
    await page.getByText(/Total Gross Ticket Sales/i).waitFor({ timeout: 8000 });
    console.log("E2E organiser console flow passed.");

    // 3. Responsive viewport horizontal-overflow checks across viewports
    for (const vp of VIEWPORTS) {
      await page.setViewportSize(vp);
      for (const route of ["/", "/events", "/trips", "/exclusive-access", "/promoter/apply", "/events/solstice-soundwave-bengaluru-2026/book", "/organiser", "/promoter", "/admin", "/staff"]) {
        await page.goto(`${BASE_URL}${route}`, { waitUntil: "domcontentloaded" });
        const overflow = await page.evaluate(() => {
          return document.documentElement.scrollWidth > window.innerWidth + 1;
        });
        assert.equal(
          overflow,
          false,
          `Horizontal overflow detected at ${vp.width}x${vp.height} on ${route}`
        );
      }
    }
    console.log(`Responsive overflow checks passed across all ${VIEWPORTS.length} viewports.`);
  } finally {
    await browser.close();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
