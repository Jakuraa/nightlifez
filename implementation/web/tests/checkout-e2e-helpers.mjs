/**
 * Shared browser steps for the linear checkout (picker → OTP → pay → "I've paid" → waiting),
 * used by e2e-linear-checkout.mjs and the older suites that book tickets or passes.
 */
import assert from "node:assert/strict";

/** "₹1,605.00" → "1605.00" */
export const amountTextOf = (display) => display.replace(/[₹,\s]/g, "");

export async function settle(page) {
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
}

/** Fills the inline phone OTP gate (`${prefix}-*` testids) when it is shown. */
export async function passOtpGate(page, prefix, phone) {
  const input = page.getByTestId(`${prefix}-phone-input`);
  await input.waitFor({ timeout: 15000 });
  await input.fill(phone);
  await page.getByTestId(`${prefix}-send-btn`).click();
  await page.getByTestId(`${prefix}-synthetic-otp`).click();
  await page.getByTestId(`${prefix}-verify-btn`).click();
}

/**
 * Step 2 for tickets: open the picker, choose the tier and quantity, Continue (verifying the
 * phone if needed) and land on the pay screen. Returns the booking id and the server view.
 */
export async function bookTicketsToPay(page, { baseUrl, eventSlug, tierId = null, qty = 1, phone, viaEventPage = false, promoCode = null }) {
  if (viaEventPage) {
    await page.goto(`${baseUrl}/events/${eventSlug}`, { waitUntil: "load" });
    await settle(page);
    await page.locator(`a[href="/events/${eventSlug}/book"]:visible`).first().click();
  } else {
    await page.goto(`${baseUrl}/events/${eventSlug}/book`, { waitUntil: "load" });
  }
  await page.getByTestId("ticket-picker").waitFor({ timeout: 20000 });
  if (tierId) await page.getByTestId(`picker-tier-${tierId}`).click();
  for (let i = 1; i < qty; i++) await page.getByTestId("picker-qty-plus").click();
  assert.equal((await page.getByTestId("picker-qty").innerText()).trim(), String(qty));
  if (promoCode) {
    await page.getByTestId("picker-promo-toggle").click();
    await page.getByTestId("picker-promo-input").fill(promoCode);
    await page.getByTestId("picker-promo-apply").click();
    await page.getByTestId("picker-promo-applied").waitFor({ timeout: 15000 });
  }
  await page.waitForFunction(() => !/…/.test(document.querySelector('[data-testid="picker-total"]')?.textContent ?? "…"), null, {
    timeout: 15000
  });
  const pickerTotal = (await page.getByTestId("picker-total").innerText()).trim();
  const bookingResponse = page
    .waitForResponse((r) => r.url().endsWith("/api/bookings") && r.request().method() === "POST" && r.ok(), { timeout: 150000 })
    .then((r) => r.json())
    .catch(() => null);
  await page.getByTestId("picker-continue").click();
  const otp = page.getByTestId("checkout-otp-phone-input");
  const pay = page.getByTestId("checkout-pay");
  const err = page.getByTestId("picker-error");
  await otp.or(pay).or(err).first().waitFor({ timeout: 20000 });
  if (await err.isVisible().catch(() => false)) {
    const msg = await err.innerText();
    // The booking API allows 25 holds per IP per minute; a fast suite can exceed that.
    if (!/Too many booking requests/i.test(msg)) throw new Error(`picker: ${msg}`);
    console.log("    … booking rate limit hit; waiting 61s and pressing Continue again");
    await page.waitForTimeout(61_000);
    await page.getByTestId("picker-continue").click();
    await otp.or(pay).first().waitFor({ timeout: 20000 });
  }
  if (await otp.isVisible().catch(() => false)) await passOtpGate(page, "checkout-otp", phone);
  await page.waitForURL(/\/checkout\/ticket\/[^/?#]+/, { timeout: 20000 });
  await pay.waitFor({ timeout: 20000 });
  const bookingId = decodeURIComponent(new URL(page.url()).pathname.split("/").pop());
  const view = await checkoutView(page, baseUrl, "ticket", bookingId);
  return { bookingId, pickerTotal, booking: await bookingResponse, ...view };
}

/** Step 2 for passes: the plan's picker page → Continue → pay screen. */
export async function joinPassToPay(page, { baseUrl, planId, phone }) {
  await page.goto(`${baseUrl}/exclusive-access/join/${encodeURIComponent(planId)}`, { waitUntil: "load" });
  await page.getByTestId("pass-picker").waitFor({ timeout: 20000 });
  await page.getByTestId("pass-continue").click();
  const otp = page.getByTestId("exclusive-otp-phone-input");
  const pay = page.getByTestId("checkout-pay");
  const err = page.getByTestId("pass-error");
  await otp.or(pay).or(err).first().waitFor({ timeout: 20000 });
  if (await err.isVisible().catch(() => false)) throw new Error(`pass picker: ${await err.innerText()}`);
  if (await otp.isVisible().catch(() => false)) await passOtpGate(page, "exclusive-otp", phone);
  await page.waitForURL(/\/checkout\/pass\/[^/?#]+/, { timeout: 20000 });
  await pay.waitFor({ timeout: 20000 });
  const membershipId = decodeURIComponent(new URL(page.url()).pathname.split("/").pop());
  const view = await checkoutView(page, baseUrl, "pass", membershipId);
  return { membershipId, ...view };
}

/** The buyer's server-side checkout view (same session as the page). */
export async function checkoutView(page, baseUrl, kind, id) {
  const res = await page.request.get(`${baseUrl}/api/checkout/${kind}/${encodeURIComponent(id)}`);
  assert.equal(res.status(), 200, await res.text());
  const json = await res.json();
  return { checkout: json.checkout, variant: json.variant, launchMethod: json.launchMethod, referenceCode: json.checkout.referenceCode };
}

/** "I've paid" (or Android wizard Steps 1->4) → name (+ optional UTR) → Send → the waiting screen. */
export async function claimPaid(page, { payerName = "Asha K", utr = "" } = {}) {
  const wizard = page.getByTestId("android-upi-wizard");
  if ((await wizard.count()) > 0) {
    while ((await wizard.getAttribute("data-step")) !== "4") {
      await page.getByTestId("wizard-continue-btn").click();
    }
  } else {
    await page.getByTestId("pay-ive-paid").click();
  }
  await page.getByTestId("paid-form").waitFor();
  await page.getByTestId("paid-payer-name").fill(payerName);
  if (utr) await page.getByTestId("paid-utr").fill(utr);
  await page.getByTestId("paid-submit").click();
  await page.getByTestId("checkout-waiting").waitFor({ timeout: 20000 });
}

/** Organiser inbox → find the claim by reference → tick the bank-credit box → Confirm. */
export async function organiserConfirm(page, baseUrl, referenceCode) {
  const row = await openInboxRow(page, baseUrl, referenceCode);
  await row.getByTestId("inbox-open").click();
  const dialog = page.getByTestId("payment-dialog");
  await dialog.waitFor();
  const approve = dialog.getByTestId("dialog-approve");
  assert.equal(await approve.isDisabled(), true, "Confirm is disabled until the bank credit is ticked");
  await dialog.getByTestId("dialog-bank-confirm").check();
  await approve.click();
  await dialog.waitFor({ state: "detached", timeout: 15000 });
}

export async function organiserReject(page, baseUrl, referenceCode, reason) {
  const row = await openInboxRow(page, baseUrl, referenceCode);
  await row.getByTestId("inbox-open").click();
  const dialog = page.getByTestId("payment-dialog");
  await dialog.waitFor();
  await dialog.getByTestId("dialog-reject-start").click();
  await dialog.getByTestId("dialog-reject-reason").fill(reason);
  await dialog.getByTestId("dialog-reject-confirm").click();
  await dialog.waitFor({ state: "detached", timeout: 15000 });
}

export async function openInboxRow(page, baseUrl, referenceCode) {
  if (!(await page.getByTestId("payment-inbox").isVisible().catch(() => false))) {
    await page.goto(`${baseUrl}/organiser`, { waitUntil: "load" });
    await settle(page);
    await page.getByRole("button", { name: /^payments$/i }).first().click();
    await page.getByTestId("payment-inbox").waitFor({ timeout: 15000 });
  }
  await page.getByTestId("inbox-status-filter").selectOption("");
  await page.getByTestId("inbox-search").fill(referenceCode);
  await page.waitForFunction(
    (r) => {
      const rows = [...document.querySelectorAll('[data-testid="inbox-row"]')];
      return rows.length === 1 && rows[0].getAttribute("data-ref") === r;
    },
    referenceCode,
    { timeout: 15000 }
  );
  return page.locator(`[data-testid="inbox-row"][data-ref="${referenceCode}"]`);
}
