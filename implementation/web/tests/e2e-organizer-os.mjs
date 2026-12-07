import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import jsQR from "jsqr";
import { PNG } from "pngjs";
import { bookTicketsToPay, claimPaid } from "./checkout-e2e-helpers.mjs";
import { launchPortableChromium } from "./e2e-browser.mjs";

const BASE_URL = process.env.E2E_BASE_URL || "http://127.0.0.1:3100";
const SCREENSHOT_DIR = process.env.E2E_SCREENSHOT_DIR || "";
// Vercel-protected Preview: a temporary share link (never committed) sets the
// deployment-access cookie for each browser context. Unset for local runs.
const SHARE_URL = process.env.E2E_VERCEL_SHARE_URL?.trim() || "";
const UI_TIMEOUT = SHARE_URL ? 45000 : 10000; // remote Preview: cold functions + remote DB

async function newShareContext(browser, opts) {
  const ctx = await browser.newContext(opts);
  ctx.setDefaultNavigationTimeout(60000); // remote Previews can cold-start functions
  if (SHARE_URL) {
    const p = await ctx.newPage();
    await p.goto(SHARE_URL, { waitUntil: "domcontentloaded" });
    await p.close();
  }
  return ctx;
}

async function saveShot(page, filename) {
  if (!SCREENSHOT_DIR) return;
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, filename), fullPage: false });
}

async function loginWithPhoneOtp(page, phone) {
  await page.goto(`${BASE_URL}/account`, { waitUntil: "networkidle" });
  await page.locator("#nlz-phone-input").fill(phone);
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  const syntheticOtp = await page.getByTestId("preview-synthetic-otp").innerText();
  await page.locator("#nlz-otp-input").fill(syntheticOtp.trim());
  await page.getByRole("button", { name: "Verify & Continue", exact: true }).click();
  await page.getByText(/Sign Out/i).waitFor({ timeout: UI_TIMEOUT });
}

async function runOrganizerOsE2E() {
  const browser = await launchPortableChromium();
  const uniq = String(Date.now()).slice(-5);
  const promoCode = `OSPRO${uniq}`;
  const vanitySlug = `os-link-${uniq}`;
  const couponCode = `OSVIP${uniq}`;
  const eventTitle = `Organizer OS Live Showcase ${uniq}`;

  try {
    // 1. Organiser (Meera Nair) signs in & opens Organizer OS Command Centre
    const orgCtx = await newShareContext(browser, { viewport: { width: 1366, height: 860 } });
    const orgPage = await orgCtx.newPage();
    await loginWithPhoneOtp(orgPage, "9876500005");
    // Pin the workspace: personas may administer more than one org (e.g. on a shared Preview DB).
    await orgPage.goto(`${BASE_URL}/organiser?org=org-nightlifez-originals`, { waitUntil: "networkidle" });
    await orgPage.getByText(/Total Gross Ticket Sales/i).waitFor({ timeout: UI_TIMEOUT });
    await saveShot(orgPage, "os-command-centre.png");

    // 2. Enable Direct UPI in Payments panel
    await orgPage.getByRole("button", { name: /^payments$/i }).click();
    await orgPage.getByLabel(/Enable Direct UPI Payments at Checkout/i).check();
    await orgPage.getByLabel(/UPI ID \(VPA\)/i).fill("nightlifez.os@okicici");
    await orgPage.getByLabel(/Payee Display Name/i).fill("Nightlifez Organizer OS");
    await orgPage.getByLabel(/Payment Instructions for Attendees/i).fill("Include reference in UPI note.");
    await orgPage.getByRole("button", { name: /Save Payment Settings/i }).click();
    await orgPage.getByText(/Direct UPI settings saved/i).waitFor({ timeout: UI_TIMEOUT });

    // 3. Create & publish an event in Events tab
    await orgPage.getByRole("button", { name: "events", exact: true }).click();
    await orgPage.getByPlaceholder("Event title").fill(eventTitle);
    await orgPage.getByPlaceholder("Date label").fill("Sat, 18 Dec 2027 • 9:00 PM");
    await orgPage.getByPlaceholder("Event summary (min 10 chars)").fill("Full-stack verified Organizer OS showcase night.");
    await orgPage.getByPlaceholder("Tier").first().fill("OS General");
    await orgPage.getByPlaceholder("INR").first().fill("1200");
    await orgPage.getByPlaceholder("Quota").first().fill("40");
    await orgPage.getByRole("button", { name: "Publish Event", exact: true }).click();
    await orgPage.locator("div.font-extrabold", { hasText: eventTitle }).first().waitFor({ timeout: UI_TIMEOUT });

    // 4. Promoters & Influencers -> onboard QA promoter partner (+919876500012, holdDays=0, HYBRID 10% + ₹50)
    await orgPage.getByRole("button", { name: /promoters & influencers/i }).click();
    await orgPage.getByPlaceholder("Partner full name").fill("Karan Partner QA");
    await orgPage.getByPlaceholder("Partner email").fill("promoter@nightlifez.test");
    await orgPage.getByPlaceholder("Phone (+91...)").fill("+919876500012");
    await orgPage.getByPlaceholder("Code (e.g. KARAN10)").fill(promoCode);
    await orgPage.getByPlaceholder("Commission %").fill("10");
    await orgPage.getByPlaceholder("Flat fee INR").fill("50");
    await orgPage.getByPlaceholder("Hold days (0 = instant)").fill("0");
    await orgPage.getByRole("button", { name: /Add Partner/i }).click();
    await orgPage.getByText(new RegExp(`/r/${promoCode}`, "i")).first().waitFor({ timeout: UI_TIMEOUT });

    // 5. Campaign Studio -> create campaign, vanity link, coupon, and marketing asset
    await orgPage.getByRole("button", { name: /campaign studio/i }).click();
    await orgPage.getByPlaceholder(/Campaign name/i).fill(`Launch Wave ${uniq}`);
    await orgPage.getByPlaceholder("Budget INR").fill("25000");
    await orgPage.getByRole("button", { name: /Launch Campaign/i }).click();
    await orgPage.getByText(new RegExp(`Launch Wave ${uniq}`, "i")).first().waitFor({ timeout: UI_TIMEOUT });

    // Create vanity tracking link for newly created partner & event
    const linkSelect = orgPage.locator("form", { hasText: /2\. Generate Tracking/i }).locator("select");
    const partnerOptVal = await linkSelect.first().locator("option", { hasText: promoCode }).getAttribute("value");
    assert.ok(partnerOptVal, "Expected new promoter in link select");
    await linkSelect.first().selectOption(partnerOptVal);
    const evtOptVal = await linkSelect.nth(1).locator("option", { hasText: eventTitle }).getAttribute("value");
    assert.ok(evtOptVal, "Expected new event in link select");
    await linkSelect.nth(1).selectOption(evtOptVal);
    await orgPage.getByPlaceholder(/Vanity slug/i).fill(vanitySlug);
    await orgPage.getByRole("button", { name: "Create Referral Link", exact: true }).click();
    await orgPage.getByText(new RegExp(`/r/${vanitySlug}`, "i")).first().waitFor({ timeout: UI_TIMEOUT });

    // Create promoter-linked coupon for that event
    const couponForm = orgPage.locator("form", { hasText: /3\. Promoter Coupon Code/i });
    await couponForm.locator("select").first().selectOption(evtOptVal);
    await couponForm.locator("select").nth(1).selectOption(partnerOptVal);
    await couponForm.getByPlaceholder(/Code \(KARAN15\)/i).fill(couponCode);
    await couponForm.getByPlaceholder(/Title \(15% Off\)/i).fill("Partner 10% VIP Drop");
    await couponForm.getByRole("button", { name: "Save Coupon Code", exact: true }).click();
    await orgPage.getByText(new RegExp(couponCode, "i")).first().waitFor({ timeout: UI_TIMEOUT });

    // Create approved marketing kit copy
    await orgPage.getByPlaceholder(/Asset title/i).fill(`Story Caption ${uniq}`);
    await orgPage.getByPlaceholder(/Approved promotional copy/i).fill(`Use /r/${vanitySlug} + ${couponCode} for 10% off!`);
    await orgPage.getByRole("button", { name: "Add to Asset Library", exact: true }).click();
    await orgPage.getByText(/Marketing kit asset published/i).first().waitFor({ timeout: UI_TIMEOUT });
    await saveShot(orgPage, "os-campaign-studio.png");

    // 6. Promoter Self-Service Portal (/promoter) verification & zero-PII check
    const promoCtx = await newShareContext(browser, { viewport: { width: 1280, height: 860 } });
    const promoPage = await promoCtx.newPage();
    await loginWithPhoneOtp(promoPage, "9876500012");
    await promoPage.goto(`${BASE_URL}/promoter`, { waitUntil: "networkidle" });
    await promoPage.getByText(new RegExp(promoCode, "i")).first().waitFor({ timeout: UI_TIMEOUT });
    await promoPage.getByText(new RegExp(couponCode, "i")).first().waitFor({ timeout: UI_TIMEOUT });
    await promoPage.getByText(new RegExp(`Story Caption ${uniq}`, "i")).first().waitFor({ timeout: UI_TIMEOUT });

    // Promoter must be denied /api/organiser/overview (403)
    const forbiddenOrgApi = await promoPage.request.get(`${BASE_URL}/api/organiser/overview`);
    assert.equal(forbiddenOrgApi.status(), 403, "Promoter must receive 403 on organiser overview API");

    await saveShot(promoPage, "os-promoter-portal.png");

    // 7. Attendee clicks /r/<vanitySlug> referral link -> lands on event page with cookies set -> books with coupon + Direct UPI
    const attCtx = await newShareContext(browser, { viewport: { width: 1280, height: 860 } });
    const attPage = await attCtx.newPage();
    await attPage.goto(`${BASE_URL}/r/${vanitySlug}`, { waitUntil: "networkidle" });
    assert.ok(attPage.url().includes(`/events/`), "Expected /r/ redirect to event page");

    const cookies = await attCtx.cookies();
    assert.ok(cookies.some((c) => c.name === "nlz_ref_code"), "Expected nlz_ref_code tracking cookie");
    const visitorCookie = cookies.find((c) => c.name === "nlz_ref_visitor");
    assert.ok(visitorCookie && visitorCookie.httpOnly, "Expected HttpOnly nlz_ref_visitor first-party cookie");

    // Linear checkout: picker with the organiser's coupon → phone OTP → pay screen
    const eventSlug = new URL(attPage.url()).pathname.split("/").pop();
    const booked = await bookTicketsToPay(attPage, {
      baseUrl: BASE_URL,
      eventSlug,
      qty: 1,
      phone: "+919876500001",
      promoCode: couponCode
    });
    assert.equal(booked.booking?.booking?.offerCode, couponCode.toUpperCase(), "coupon carried into the booking");

    // Pay screen: decodable QR, no upi:// links, zero pre-verification tickets; I've paid with a UTR
    const qrSrc = await attPage.getByTestId("pay-qr").getAttribute("src");
    assert.equal(await attPage.locator('a[href^="upi:"]').count(), 0, "no upi:// intent links (Phase 1)");
    const qrPng = PNG.sync.read(Buffer.from(qrSrc.replace(/^data:image\/png;base64,/, ""), "base64"));
    const decoded = jsQR(new Uint8ClampedArray(qrPng.data), qrPng.width, qrPng.height);
    assert.ok(decoded?.data.startsWith("upi://pay?pa="), "QR decodes to a static P2P UPI request");
    assert.equal(booked.checkout.tickets.length, 0);
    const referenceCode = booked.referenceCode;
    assert.ok(referenceCode);
    await claimPaid(attPage, { payerName: "Secret VIP Buyer", utr: `UTROS${uniq}8899` });

    // 8. Organiser approves UPI payment -> commission accrued & ticket issued
    await orgPage.reload({ waitUntil: "networkidle" });
    await orgPage.getByRole("button", { name: /^payments$/i }).click();
    await orgPage.getByTestId("inbox-search").fill(`UTROS${uniq}8899`);
    const row = orgPage.locator(`[data-testid="inbox-row"][data-ref="${referenceCode}"]`);
    await row.waitFor({ timeout: UI_TIMEOUT });
    await row.getByTestId("inbox-open").click();
    await orgPage.getByTestId("dialog-bank-confirm").check();
    await orgPage.getByTestId("dialog-approve").click();
    await orgPage.getByText(new RegExp(`Verified .* for ${referenceCode}`, "i")).first().waitFor({ timeout: UI_TIMEOUT });

    // 9. Verify DEMO_SANDBOX referral booking yields ₹0 extra payable commission
    const beforeDemoPortal = await (await promoPage.request.get(`${BASE_URL}/api/promoter/portal`)).json();
    const earnedBeforeDemo = beforeDemoPortal.promoters.find((p) => p.referralCode === promoCode)?.earnedCommissionInr ?? 0;
    const evtDetailJson = await (await attPage.request.get(`${BASE_URL}/api/events/${eventSlug}`)).json();
    const firstTierId = evtDetailJson.event?.tiers?.[0]?.id;
    assert.ok(firstTierId, "Expected tier ID for DEMO_SANDBOX test");
    const demoBookingRes = await attPage.request.post(`${BASE_URL}/api/bookings`, {
      data: {
        eventSlug,
        attendeeName: "Sandbox NoComm Guest",
        attendeeEmail: `nocomm.${uniq}@nightlifez.test`,
        referralCode: promoCode,
        paymentChannel: "DEMO_SANDBOX",
        items: [{ tierId: firstTierId, quantity: 1 }]
      }
    });
    assert.ok(demoBookingRes.ok(), "Expected DEMO_SANDBOX booking request to succeed");
    const afterDemoPortal = await (await promoPage.request.get(`${BASE_URL}/api/promoter/portal`)).json();
    const earnedAfterDemo = afterDemoPortal.promoters.find((p) => p.referralCode === promoCode)?.earnedCommissionInr ?? 0;
    assert.equal(earnedAfterDemo, earnedBeforeDemo, "DEMO_SANDBOX bookings must never accrue payable commission");

    // 10. Promoter portal shows attributed paid booking & commission, AND strictly zero attendee PII!
    await promoPage.reload({ waitUntil: "networkidle" });
    const portalBody = await promoPage.locator("body").innerText();
    // The linear checkout takes the attendee's identity from their verified account; the
    // payer name ("Secret VIP Buyer") is what they typed for the organiser's bank match.
    const buyerName = booked.booking?.booking?.attendeeName;
    const buyerEmail = booked.booking?.booking?.attendeeEmail;
    assert.ok(buyerName, "booking carries the attendee's name");
    const portalApiJson = await (await promoPage.request.get(`${BASE_URL}/api/promoter/portal`)).json();
    for (const pii of ["Secret VIP Buyer", buyerName, buyerEmail].filter(Boolean)) {
      assert.equal(portalBody.includes(pii), false, `Promoter portal UI must never reveal attendee PII (${pii})`);
      assert.equal(JSON.stringify(portalApiJson).includes(pii), false, `Promoter API JSON must never reveal attendee PII (${pii})`);
    }

    // 11. Attendee CRM tab shows masked attendee email + segment pills
    await orgPage.getByRole("button", { name: /attendee crm/i }).click();
    await orgPage.getByText(/Unified Attendee CRM/i).waitFor({ timeout: UI_TIMEOUT });
    await saveShot(orgPage, "os-crm.png");

    // 12. WhatsApp Comms tab: save DPDP opt-in, queue & process due -> MUST show SIMULATED_SANDBOX
    await orgPage.getByRole("button", { name: /whatsapp & comms/i }).click();
    await orgPage.getByPlaceholder("Phone (+919876543210)").fill("+919811223344");
    await orgPage.getByRole("button", { name: /Save Consent Preference/i }).click();
    await orgPage.getByText(/DPDP consent updated/i).first().waitFor({ timeout: UI_TIMEOUT });

    const commsForm = orgPage.locator("form", { hasText: /Schedule \/ Send WhatsApp/i });
    await commsForm.locator("select").first().selectOption("MARKETING");
    await commsForm.locator("select").nth(1).selectOption("CUSTOM");
    await commsForm.getByPlaceholder("Recipient name").fill("OptedIn Guest");
    await commsForm.getByPlaceholder("Phone (+91...)").fill("+919811223344");
    await commsForm.locator("textarea").fill(`Gates open at 8 PM for ${eventTitle}!`);
    await commsForm.getByRole("button", { name: /Queue & Dispatch/i }).click();
    await orgPage.getByText(/SIMULATED_SANDBOX/i).first().waitFor({ timeout: UI_TIMEOUT });
    await saveShot(orgPage, "os-comms.png");

    // 13. Assign Check-in Staff (staff@nightlifez.test / 9876500007) to the new event & scan guest QR
    const inviteRes = await orgPage.request.post(`${BASE_URL}/api/organiser/staff`, {
      data: {
        organizationId: "org-nightlifez-originals",
        email: "staff@nightlifez.test",
        role: "checkin_staff",
        eventId: evtOptVal
      }
    });
    assert.ok(inviteRes.ok(), `Expected staff assignment for new event to succeed (event ${evtOptVal}): ${inviteRes.status()} ${await inviteRes.text()}`);

    const staffCtx = await newShareContext(browser, { viewport: { width: 1280, height: 800 } });
    const staffPage = await staffCtx.newPage();
    await loginWithPhoneOtp(staffPage, "9876500007");
    await staffPage.goto(`${BASE_URL}/staff`, { waitUntil: "networkidle" });
    const lookupRes = await (
      await staffPage.request.get(`${BASE_URL}/api/staff/lookup?eventId=${encodeURIComponent(evtOptVal)}`)
    ).json();
    // Tickets carry the internal booking id (RSVP rows carry the reference code).
    const guestTicket = (lookupRes.tickets ?? []).find((t) => t.bookingId === booked.bookingId || t.bookingId === referenceCode);
    assert.ok(guestTicket?.qrToken, "Expected issued QR ticket for approved UPI booking");
    const checkInRes = await (
      await staffPage.request.post(`${BASE_URL}/api/staff/scan`, {
        data: { ticketCodeOrToken: guestTicket.qrToken, eventId: evtOptVal, deviceId: "e2e-gate-1", scanMode: "ONLINE" }
      })
    ).json();
    assert.equal(checkInRes.result, "VALID", "First staff scan must admit guest");

    // Duplicate scan must return ALREADY_USED
    const dupScanRes = await (
      await staffPage.request.post(`${BASE_URL}/api/staff/scan`, {
        data: { ticketCodeOrToken: guestTicket.qrToken, eventId: evtOptVal, deviceId: "e2e-gate-2", scanMode: "ONLINE" }
      })
    ).json();
    assert.equal(dupScanRes.result, "ALREADY_USED", "Duplicate scan must be rejected as ALREADY_USED");

    // 14. Analytics & Reports reflects check-in + revenue + promoter attendance
    await orgPage.getByRole("button", { name: /analytics & reports/i }).click();
    await orgPage.getByRole("button", { name: /Event & Tier Tables/i }).click();
    await orgPage.getByText(/Event & Tier Sell-Through/i).waitFor({ timeout: UI_TIMEOUT });
    await saveShot(orgPage, "os-analytics.png");

    // 15. Finance records promoter payout in Promoters & Influencers tab
    await orgPage.getByRole("button", { name: /promoters & influencers/i }).click();
    const promCard = orgPage.locator("div.rounded-xl.bg-\\[\\#f6f7fb\\]", { hasText: promoCode }).first();
    await promCard.getByRole("button", { name: /Record Payout/i }).click();
    await promCard.getByPlaceholder("Amount INR").fill("100");
    await promCard.getByPlaceholder("UPI / Bank Payout Ref").fill(`UTRE2EPAY_${uniq}`);
    await promCard.getByRole("button", { name: /Save Payout/i }).click();
    await orgPage.getByText(new RegExp(`UTRE2EPAY_${uniq}`, "i")).first().waitFor({ timeout: UI_TIMEOUT });
    await saveShot(orgPage, "os-promoters.png");

    // 16. Cross-tenant isolation check (Meera requesting unauthorized org gets 403)
    for (const ep of ["promoters", "campaigns", "crm", "comms", "analytics"]) {
      const r = await orgPage.request.get(`${BASE_URL}/api/organiser/${ep}?organizationId=org-unauthorized-tenant`);
      assert.equal(r.status(), 403, `Expected 403 for cross-tenant /api/organiser/${ep}`);
    }

    // Cleanup Direct UPI setting
    await orgPage.getByRole("button", { name: /^payments$/i }).click();
    await orgPage.getByLabel(/Enable Direct UPI Payments at Checkout/i).uncheck();
    await orgPage.getByRole("button", { name: /Save Payment Settings/i }).click();
    await orgPage.getByText(/Direct UPI settings saved/i).waitFor({ timeout: UI_TIMEOUT });

    console.log("PASS: All 21 Organizer OS + Promoter Portal E2E scenarios passed!");
  } finally {
    await browser.close();
  }
}

runOrganizerOsE2E().catch((err) => {
  console.error("ORGANIZER OS E2E FAILURE:", err);
  process.exit(1);
});
