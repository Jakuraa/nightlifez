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

    await page.getByRole("button", { name: "2", exact: true }).click();
    await page.getByRole("button", { name: "Proceed", exact: true }).click();
    await page.getByRole("button", { name: /NIGHT15/i }).click();
    await page.getByRole("button", { name: /Lock Tickets with 10-Minute Inventory Hold/i }).click();
    await page.getByText(/INVENTORY HOLD ACTIVE/i).waitFor({ timeout: 8000 });

    await page.getByPlaceholder("Asha Rao").fill("Playwright QA User");
    await page.getByPlaceholder("asha@example.com").fill("qa@nightlifez.test");
    await page.getByRole("button", { name: /Verify Phone & Complete Booking|Confirm Demo Reservation/i }).click();
    await page.getByTestId("checkout-otp-phone-input").fill("+919876500001");
    await page.getByTestId("checkout-otp-send-btn").click();
    await page.getByTestId("checkout-otp-synthetic-otp").click();
    await page.getByTestId("checkout-otp-verify-btn").click();
    await page.getByText(/DEMO RESERVATION CONFIRMED/i).waitFor({ timeout: 10000 });
    console.log("E2E attendee booking & hold flow passed.");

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
