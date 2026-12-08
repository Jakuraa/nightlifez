/**
 * R2.5 creator programme, end to end, at 360x800 and 1440x900:
 * organiser creates a campaign -> invites a creator -> the creator copies the link ->
 * a buyer books via the link with the code -> the organiser verifies -> the creator sees "earned" ->
 * refund -> "reversed" -> a new sale -> payable -> the organiser records a payout -> the creator sees "paid".
 *
 * Held -> payable needs 48h after the event. With DATABASE_URL set (local/CI) the test moves that one
 * commission's payable time into the past (a test-only clock shift); on a remote Preview it skips the
 * payout leg and says so.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { bookTicketsToPay, claimPaid, organiserConfirm } from "./checkout-e2e-helpers.mjs";
import { launchPortableChromium } from "./e2e-browser.mjs";

const BASE_URL = process.env.E2E_BASE_URL || "http://127.0.0.1:3100";
const SCREENSHOT_DIR = process.env.E2E_SCREENSHOT_DIR || "";
const SHARE_URL = process.env.E2E_VERCEL_SHARE_URL?.trim() || "";
const UI_TIMEOUT = SHARE_URL ? 45000 : 15000;
const ORG_ID = "org-nightlifez-originals";
const ORGANISER_PHONE = "9876500005";

const SPEC_VIEWPORTS = [
  { width: 360, height: 800 },
  { width: 844, height: 390 },
  { width: 820, height: 1180 },
  { width: 1440, height: 900 }
];
const overflows = (page) => page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);

const rnd = () => String(Math.floor(Math.random() * 1e5)).padStart(5, "0");

async function ctxFor(browser, viewport) {
  // A real phone browser: the redirect does not count HeadlessChrome (a bot) as a creator click.
  const userAgent = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
  const ctx = await browser.newContext({ viewport, userAgent, permissions: ["clipboard-read", "clipboard-write"] });
  ctx.setDefaultNavigationTimeout(60000);
  if (SHARE_URL) {
    const p = await ctx.newPage();
    await p.goto(SHARE_URL, { waitUntil: "domcontentloaded" });
    await p.close();
  }
  return ctx;
}

async function shot(page, name) {
  if (!SCREENSHOT_DIR) return;
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, name), fullPage: false });
}

async function login(page, phone) {
  await page.goto(`${BASE_URL}/account`, { waitUntil: "networkidle" });
  await page.locator("#nlz-phone-input").fill(phone);
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  const otp = await page.getByTestId("preview-synthetic-otp").innerText();
  await page.locator("#nlz-otp-input").fill(otp.trim());
  await page.getByRole("button", { name: "Verify & Continue", exact: true }).click();
  await page.getByText(/Sign Out/i).first().waitFor({ timeout: UI_TIMEOUT });
}

async function openSection(page, name) {
  const btn = page.getByRole("button", { name, exact: true }).first();
  await btn.scrollIntoViewIfNeeded();
  await btn.click();
}

/** The creator's sale row state, read from the portal (reloads first). */
async function saleState(page, ref) {
  await page.goto(`${BASE_URL}/creator`, { waitUntil: "networkidle" });
  const row = page.getByTestId(`sale-${ref}`);
  await row.waitFor({ timeout: UI_TIMEOUT });
  return row.locator("[data-state]").getAttribute("data-state");
}

async function pool() {
  if (!process.env.DATABASE_URL || SHARE_URL) return null;
  const { default: pg } = await import("pg");
  return new pg.Pool({ connectionString: process.env.DATABASE_URL });
}

// Only seeded QA numbers get a preview OTP, so each run uses its own creator and buyers
// (distinct buyers keep the "same buyer across many codes" flag out of the way).
const PHONES = {
  m360: { creator: "9876500012", buyer: "+919876500001", buyer2: "+919876500010" },
  d1440: { creator: "9876500004", buyer: "+919876500006", buyer2: "+919876500007" }
};

async function runAt(browser, viewport, label) {
  const uniq = rnd();
  const eventTitle = `R25 Creator Night ${label} ${uniq}`;
  const campaignName = `R25 Launch ${label} ${uniq}`;
  const handle = `r25c_${label}_${uniq}`.toLowerCase();
  const { creator: creatorPhone, buyer: buyerPhone, buyer2: buyer2Phone } = PHONES[label];
  console.log(`\n[${label}] ${viewport.width}x${viewport.height} handle=${handle}`);

  // 1. Organiser: Direct UPI on, publish an event, create a campaign, invite a creator.
  const orgCtx = await ctxFor(browser, viewport);
  const org = await orgCtx.newPage();
  await login(org, ORGANISER_PHONE);
  await org.goto(`${BASE_URL}/organiser?org=${ORG_ID}`, { waitUntil: "networkidle" });
  await org.getByText(/Total Gross Ticket Sales/i).first().waitFor({ timeout: UI_TIMEOUT });
  await openSection(org, "payments");
  await org.getByLabel(/Enable Direct UPI Payments at Checkout/i).check();
  await org.getByLabel(/UPI ID \(VPA\)/i).fill("nightlifez.r25@okicici");
  await org.getByLabel(/Payee Display Name/i).fill("Nightlifez R25");
  await org.getByRole("button", { name: /Save Payment Settings/i }).click();
  await org.getByText(/Direct UPI settings saved/i).waitFor({ timeout: UI_TIMEOUT });

  await openSection(org, "events");
  await org.getByPlaceholder("Event title").fill(eventTitle);
  await org.getByPlaceholder("Date label").fill("Sat, 18 Dec 2027 • 9:00 PM");
  await org.getByPlaceholder("Event summary (min 10 chars)").fill("R2.5 creator programme end-to-end night.");
  await org.getByPlaceholder("Tier").first().fill("GA");
  await org.getByPlaceholder("INR").first().fill("1000");
  await org.getByPlaceholder("Quota").first().fill("40");
  await org.getByRole("button", { name: "Publish Event", exact: true }).click();
  await org.locator("div.font-extrabold", { hasText: eventTitle }).first().waitFor({ timeout: UI_TIMEOUT });

  await openSection(org, "creators");
  const terms = org.getByRole("form", { name: "Campaign terms" });
  await terms.getByLabel("Campaign name").fill(campaignName);
  await terms.getByLabel("Commission value").fill("10");
  await terms.getByLabel("Discount type").selectOption("FLAT");
  await terms.getByLabel("Discount value").fill("100");
  await terms.getByLabel("Brief for creators").fill(`Post a story for ${eventTitle}; say "use my code".`);
  await terms.locator("label", { hasText: eventTitle }).locator("input[type=checkbox]").check();
  await terms.getByRole("button", { name: "Create campaign" }).click();
  await org.getByText("Campaign saved. Creator codes updated.").waitFor({ timeout: UI_TIMEOUT });

  // 2. Onboarding. 360: the organiser invites by WhatsApp number. 1440: the creator applies on
  // /promoter/apply and the organiser approves the application into the campaign. (A creator who
  // already applied on this database, i.e. a re-run, falls back to the invite path.)
  const crCtx = await ctxFor(browser, viewport);
  const cr = await crCtx.newPage();
  await login(cr, creatorPhone);
  let onboarding = "invite";
  if (label === "d1440") {
    await cr.goto(`${BASE_URL}/promoter/apply`, { waitUntil: "networkidle" });
    const nameInput = cr.getByTestId("creator-display-name");
    if (await nameInput.isVisible().catch(() => false)) {
      const appName = `Priya ${label} ${uniq}`;
      await nameInput.fill(appName);
      await cr.getByPlaceholder("https://instagram.com/yourhandle").fill(`https://instagram.com/${handle}`);
      await cr.getByTestId("creator-terms-checkbox").check();
      await cr.getByTestId("submit-creator-application").click();
      await cr.getByTestId("creator-application-status").waitFor({ timeout: UI_TIMEOUT });

      await org.goto(`${BASE_URL}/organiser?org=${ORG_ID}`, { waitUntil: "networkidle" });
      await openSection(org, "creators");
      await org.getByLabel(`Campaign for ${appName}`).selectOption({ label: campaignName });
      await org.getByLabel(`Handle for ${appName}`).fill(handle);
      const appRow = org.locator("div.grid", { has: org.getByLabel(`Handle for ${appName}`) });
      await appRow.getByRole("button", { name: "Approve" }).click();
      await org.getByText(`${appName} approved into the campaign.`).first().waitFor({ timeout: UI_TIMEOUT });
      await org.getByTestId(`creator-${handle}`).waitFor({ timeout: UI_TIMEOUT });
      await shot(org, `r25-${label}-organiser-approved.png`);
      onboarding = "apply";
    } else {
      console.log(`[${label}] creator already applied on this database; using the invite path`);
    }
  }
  if (onboarding === "invite") {
    const invite = org.getByRole("form", { name: "Invite a creator" });
    await invite.getByLabel("Campaign").selectOption({ label: campaignName });
    await invite.getByPlaceholder("Creator name").fill(`Priya ${label}`);
    await invite.getByPlaceholder("WhatsApp number (+91…)").fill(creatorPhone);
    await invite.getByPlaceholder("Handle (a-z 0-9 _ -)").fill(handle);
    await invite.getByRole("button", { name: "Invite creator" }).click();
    const inviteResult = (await org.getByTestId("invite-result").innerText({ timeout: UI_TIMEOUT })).trim();
    assert.match(inviteResult, new RegExp(`/r/${handle}`), "invite shows the vanity link");
    assert.match(inviteResult, /not sent \(live sends are off\)/, "no real WhatsApp message");
    await shot(org, `r25-${label}-organiser-invite.png`);
  }

  // 3. Creator: first run (link, code, brief) -> copy the link.
  await cr.goto(`${BASE_URL}/creator`, { waitUntil: "networkidle" });
  const welcome = cr.getByRole("region", { name: "Welcome" });
  const dashboard = cr.getByRole("region", { name: "Your earnings" });
  await welcome.or(dashboard).first().waitFor({ timeout: UI_TIMEOUT });
  // First run is shown once per creator; a creator already onboarded (a re-run on the same database)
  // finds the new campaign's link on the dashboard instead.
  const firstRun = await welcome.isVisible();
  const scope = firstRun ? welcome : cr.getByRole("region", { name: `Campaign ${campaignName}` });
  const linkId = firstRun ? "copy-your-link" : "copy-campaign-link";
  const link = (await scope.getByTestId(linkId).innerText()).trim();
  const code = (await cr.getByTestId("copy-your-code").first().innerText()).trim();
  assert.match(link, new RegExp(`/r/${handle}$`));
  assert.ok(code.length >= 3);
  await scope.getByText(/Post a story for/).first().waitFor();
  await scope.getByRole("button", { name: firstRun ? "Copy your link" : "Copy campaign link" }).click();
  await scope.getByRole("button", { name: "Copied" }).waitFor();
  const clip = await cr.evaluate(() => navigator.clipboard.readText()).catch(() => link);
  assert.equal(clip, link, "the copy button copies the link");
  const waHref = await scope.getByRole("link", { name: "Share on WhatsApp" }).first().getAttribute("href");
  assert.ok(waHref?.startsWith("https://wa.me/?text="), "WhatsApp share is a plain link");
  await shot(cr, `r25-${label}-creator-${firstRun ? "first-run" : "campaign"}.png`);
  if (firstRun) await cr.getByRole("button", { name: "Go to my dashboard" }).click();
  await dashboard.waitFor();
  // "0" vs "no data": a creator with a link has 0 clicks, not a dash.
  assert.equal(await cr.getByLabel("no data").count(), 0, "a creator with a link shows real zeros");

  // 3. Buyer: open the link (302 + 30-day cookie) and book with the code (₹100 off, server-side).
  const buyCtx = await ctxFor(browser, viewport);
  const buyer = await buyCtx.newPage();
  await buyer.goto(link, { waitUntil: "networkidle" });
  assert.match(buyer.url(), /\/events\//, "the link lands on the event");
  const refCookie = (await buyCtx.cookies()).find((c) => c.name === "nlz_ref_visitor");
  assert.ok(refCookie?.httpOnly, "first-party HttpOnly visitor cookie");
  const days = (refCookie.expires * 1000 - Date.now()) / 86400e3;
  assert.ok(days > 29.9 && days <= 30.01, `cookie lasts 30 days (got ${days.toFixed(2)})`);
  const eventSlug = new URL(buyer.url()).pathname.split("/").pop();
  const b1 = await bookTicketsToPay(buyer, { baseUrl: BASE_URL, eventSlug, qty: 1, phone: buyerPhone, promoCode: code });
  assert.equal(b1.booking?.booking?.discountInr, 100, "creator code discount applied by the server");
  assert.equal(b1.booking?.booking?.subtotalInr - b1.booking?.booking?.discountInr, 900, "net after the creator discount");
  await claimPaid(buyer, { payerName: "Ravi Buyer", utr: `UTRR25${label}${uniq}1` });
  assert.equal(await saleState(cr, b1.referenceCode), "pending", "pending before the organiser verifies");

  // 4. Organiser verifies -> creator sees "earned" (event not over yet).
  await org.goto(`${BASE_URL}/organiser?org=${ORG_ID}`, { waitUntil: "networkidle" });
  await openSection(org, "payments");
  await organiserConfirm(org, BASE_URL, b1.referenceCode);
  assert.equal(await saleState(cr, b1.referenceCode), "earned");
  const saleText = await cr.getByTestId(`sale-${b1.referenceCode}`).innerText();
  assert.match(saleText, /•• ?\d\d/, "buyer shown masked");
  assert.ok(!saleText.includes(buyerPhone.slice(-10)), "no buyer phone");
  await shot(cr, `r25-${label}-creator-earned.png`);

  // 5. Refund -> "reversed".
  const rq = await buyer.request.post(`${BASE_URL}/api/refunds`, { data: { bookingId: b1.bookingId, reason: "Cannot attend the event" } });
  assert.ok(rq.ok(), await rq.text());
  const refundId = (await rq.json()).refund?.id;
  assert.ok(refundId);
  for (const status of ["APPROVED", "PROCESSED"]) {
    const r = await org.request.patch(`${BASE_URL}/api/refunds/${refundId}`, { data: { status } });
    assert.ok(r.ok(), await r.text());
  }
  assert.equal(await saleState(cr, b1.referenceCode), "reversed");

  // 6. A new sale through the link only -> verify -> earned -> (clock shift) -> payable.
  const buy2Ctx = await ctxFor(browser, viewport);
  const buyer2 = await buy2Ctx.newPage();
  await buyer2.goto(link, { waitUntil: "networkidle" });
  const b2 = await bookTicketsToPay(buyer2, { baseUrl: BASE_URL, eventSlug, qty: 2, phone: buyer2Phone });
  await claimPaid(buyer2, { payerName: "Asha Buyer", utr: `UTRR25${label}${uniq}2` });
  await organiserConfirm(org, BASE_URL, b2.referenceCode);
  assert.equal(await saleState(cr, b2.referenceCode), "earned");

  const db = await pool();
  if (!db) {
    console.log(`[${label}] SKIPPED payable/payout leg: no DATABASE_URL to shift the 48h-after-event window`);
    await Promise.all([orgCtx.close(), crCtx.close(), buyCtx.close(), buy2Ctx.close()]);
    return { onboarding, payout: "skipped" };
  }
  try {
    const upd = await db.query(
      `UPDATE promoter_commissions SET hold_anchor_at = NOW() - INTERVAL '49 hours', eligible_at = NOW() - INTERVAL '1 hour'
        WHERE booking_id = $1 RETURNING total_commission_inr`,
      [b2.bookingId]
    );
    assert.equal(upd.rowCount, 1);
    assert.equal(Number(upd.rows[0].total_commission_inr), 200, "10% of ₹2,000 net");
  } finally {
    await db.end();
  }
  assert.equal(await saleState(cr, b2.referenceCode), "payable");
  // The payable balance can include earlier commissions when the creator already had a record
  // in this organisation (e.g. a legacy partner); pay it all so the new sale is fully settled.
  const payable = Number((await cr.getByTestId("payable-balance").innerText()).replace(/[^0-9.]/g, ""));
  assert.ok(payable >= 200, `payable includes the ₹200 commission (got ${payable})`);

  // 7. Organiser records the payout -> creator sees "paid".
  await org.goto(`${BASE_URL}/organiser?org=${ORG_ID}`, { waitUntil: "networkidle" });
  await openSection(org, "creators");
  const card = org.getByTestId(`creator-${handle}`);
  await card.waitFor({ timeout: UI_TIMEOUT });
  await card.getByRole("button", { name: "Pay / settings" }).click();
  const payForm = card.getByRole("form", { name: /Record payout/ });
  await payForm.getByPlaceholder(/^Amount/).fill(String(payable));
  await payForm.getByPlaceholder(/UPI ID/).fill("priya@okaxis");
  await payForm.getByPlaceholder("UTR / reference").fill(`PAYR25${label}${uniq}`);
  await payForm.getByRole("button", { name: "Save payout" }).click();
  await org.getByText(/Payout of .* recorded/).first().waitFor({ timeout: UI_TIMEOUT });
  await shot(org, `r25-${label}-organiser-payout.png`);

  // CSV export: creator-level only, no buyer PII.
  const csv = await (await org.request.get(`${BASE_URL}/api/organiser/creator-program?organizationId=${ORG_ID}&format=csv`)).text();
  assert.ok(csv.includes(handle));
  for (const pii of [buyerPhone.slice(-10), buyer2Phone.slice(-10), "Ravi Buyer", "Asha Buyer"]) assert.ok(!csv.includes(pii), `CSV has no ${pii}`);

  assert.equal(await saleState(cr, b2.referenceCode), "paid");
  await cr.getByText(/UTR PAYR25/).first().waitFor();
  await shot(cr, `r25-${label}-creator-paid.png`);

  // Layout: with real data on screen, the creator portal and the organiser Creators tab must not
  // scroll sideways at the spec's viewports (phone, phone landscape, tablet, desktop).
  if (label === "d1440") {
    for (const vp of SPEC_VIEWPORTS) {
      await cr.setViewportSize(vp);
      await cr.goto(`${BASE_URL}/creator`, { waitUntil: "networkidle" });
      await cr.getByRole("region", { name: "Your earnings" }).waitFor({ timeout: UI_TIMEOUT });
      assert.equal(await overflows(cr), false, `creator portal overflows at ${vp.width}x${vp.height}`);
      await org.setViewportSize(vp);
      await org.goto(`${BASE_URL}/organiser?org=${ORG_ID}`, { waitUntil: "networkidle" });
      await openSection(org, "creators");
      await org.getByTestId(`creator-${handle}`).waitFor({ timeout: UI_TIMEOUT });
      assert.equal(await overflows(org), false, `organiser Creators tab overflows at ${vp.width}x${vp.height}`);
    }
    await cr.setViewportSize({ width: 844, height: 390 });
    await shot(cr, "r25-creator-844x390.png");
    await org.setViewportSize({ width: 820, height: 1180 });
    await shot(org, "r25-organiser-creators-820x1180.png");
  }

  await Promise.all([orgCtx.close(), crCtx.close(), buyCtx.close(), buy2Ctx.close()]);
  return { onboarding, payout: "verified" };
}

const browser = await launchPortableChromium();
try {
  const results = {};
  for (const [label, viewport] of [
    ["m360", { width: 360, height: 800 }],
    ["d1440", { width: 1440, height: 900 }]
  ]) {
    results[label] = await runAt(browser, viewport, label);
  }
  console.log(`PASS: R2.5 creator e2e ${JSON.stringify(results)}`);
} finally {
  await browser.close();
}
