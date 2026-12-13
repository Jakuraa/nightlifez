/**
 * perf/zero-cost-browsing e2e, against a built server (`next start`) on PostgreSQL:
 *  1. City picker: "/" with no cookie is the static picker; GPS denied -> manual list; picking a
 *     city sets the cookie and opens /c/<city>; revisiting "/" and "/events" is rewritten at the
 *     edge (same URL, city content in the first HTML: no picker flash, no redirect).
 *  2. Anonymous browsing makes no session/saved/demo-status API calls.
 *  3. A ?ref= link on a cached event page still attributes the booking (beacon once per
 *     session, Book link carries ref, referral_attributions row for the promoter).
 *  4. A catalogue edit (organiser publishes an event) shows on the cached city page at once.
 *
 * Env: E2E_BASE_URL (default http://127.0.0.1:3100), DATABASE_URL (same DB as the server).
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import pg from "pg";
import { launchPortableChromium } from "./e2e-browser.mjs";
import { passOtpGate, settle } from "./checkout-e2e-helpers.mjs";

const BASE_URL = (process.env.E2E_BASE_URL ?? "http://127.0.0.1:3100").replace(/\/$/, "");
const EVENT_SLUG = "tides-and-tempo-festival-goa-2026";
const PERSONAL_APIS = /\/api\/(auth\/me|saved|demo\/status|rsvps)(?:[/?]|$)/;

/**
 * A browsing context that behaves like a browser behind Vercel's CDN. Vercel strips s-maxage and
 * stale-while-revalidate before the response reaches the browser, which gets
 * "public, max-age=0, must-revalidate" and so revalidates every navigation (and middleware sees
 * it). `next start` forwards the raw ISR header, and Chromium would honour its
 * stale-while-revalidate and serve "/" from its own cache without asking the server. So the
 * browser HTTP cache (and the app's service worker) are off here.
 */
async function vercelLikeContext(browser) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: "block" });
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
  return { ctx, page };
}

async function cookieValue(ctx, name) {
  return (await ctx.cookies(BASE_URL)).find((c) => c.name === name)?.value ?? null;
}

async function cityPicker(browser) {
  // No geolocation permission granted: the browser denies the GPS request.
  const { ctx, page } = await vercelLikeContext(browser);
  const personal = [];
  page.on("request", (r) => PERSONAL_APIS.test(r.url()) && personal.push(r.url()));
  try {
    const first = await page.goto(`${BASE_URL}/`, { waitUntil: "load" });
    assert.equal(first.status(), 200);
    await page.getByTestId("city-picker").waitFor({ timeout: 15000 });
    assert.equal(await cookieValue(ctx, "nlz_preferred_city"), null, "no city cookie before a choice");

    // GPS denied -> message, the manual list stays usable
    await page.getByTestId("city-picker-gps").click();
    await page.getByTestId("city-picker-status").filter({ hasText: /denied/i }).waitFor({ timeout: 15000 });
    await page.getByTestId("city-picker-list").waitFor();
    console.log("  ✔ GPS denied -> manual city list");

    // pick Goa -> cookie -> /c/goa
    await page.locator('[data-testid="city-picker-list"] a[data-city="goa"]').click();
    await page.waitForURL(/\/c\/goa$/, { timeout: 15000 });
    assert.equal(await cookieValue(ctx, "nlz_preferred_city"), "goa");
    console.log("  ✔ pick Goa -> nlz_preferred_city=goa -> /c/goa");

    // revisit "/" -> rewritten at the edge: same URL, Goa feed in the first HTML, no picker
    for (const [path, titleRe] of [
      ["/", /Goa/],
      ["/events", /Goa/]
    ]) {
      const res = await page.goto(`${BASE_URL}${path}`, { waitUntil: "domcontentloaded" });
      assert.equal(res.status(), 200);
      assert.equal(res.request().redirectedFrom(), null, `${path}: rewrite, not redirect`);
      assert.equal(new URL(page.url()).pathname, path, `${path}: URL unchanged`);
      const html = await res.text();
      assert.match(html.match(/<title>([^<]*)/)?.[1] ?? "", titleRe, `${path}: city content in the first HTML`);
      assert.doesNotMatch(html, /data-testid="city-picker"/, `${path}: no picker flash`);
    }
    console.log('  ✔ revisit "/" and "/events" -> rewritten to Goa, no redirect, no picker flash');

    // old ?city= link -> 308 to the path form
    const legacy = await page.request.get(`${BASE_URL}/?city=mumbai`, { maxRedirects: 0 });
    assert.equal(legacy.status(), 308);
    assert.match(legacy.headers().location ?? "", /\/c\/mumbai$/);
    console.log("  ✔ /?city=mumbai -> 308 /c/mumbai");

    // anonymous browsing: event page + list, no personal API calls
    await page.goto(`${BASE_URL}/c/goa/events`, { waitUntil: "networkidle" });
    await page.goto(`${BASE_URL}/events/${EVENT_SLUG}`, { waitUntil: "networkidle" });
    assert.deepEqual(personal, [], "anonymous browsing made no session/saved/demo-status calls");
    console.log("  ✔ anonymous browsing: 0 calls to /api/auth/me, /api/saved, /api/demo/status");
  } finally {
    await ctx.close();
  }
}

async function refAttribution(browser, db) {
  const code = `ZCB${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
  const promoterId = `prm_zcb_${code.toLowerCase()}`;
  const { rows } = await db.query("SELECT id, organization_id FROM events WHERE slug = $1", [EVENT_SLUG]);
  assert.ok(rows[0], "seed event present");
  await db.query(
    `INSERT INTO promoters (id, organization_id, event_id, name, email, referral_code, commission_percent, is_active)
     VALUES ($1, $2, $3, 'ZCB e2e creator', 'zcb-e2e@nightlifez.test', $4, 10, TRUE)`,
    [promoterId, rows[0].organization_id, rows[0].id, code]
  );

  // warm the cached page so the visit below is served from the cache
  await fetch(`${BASE_URL}/events/${EVENT_SLUG}`);
  const { ctx, page } = await vercelLikeContext(browser);
  const beacons = [];
  page.on("request", (r) => r.url().endsWith("/api/tracking/touchpoint") && beacons.push(r.method()));
  // sendBeacon bodies are not visible to Playwright; the server-side row proves the payload.
  const touches = async () =>
    (await db.query("SELECT touch_type, utm_source FROM referral_touchpoints WHERE promoter_id = $1", [promoterId])).rows;
  try {
    const res = await page.goto(`${BASE_URL}/events/${EVENT_SLUG}?ref=${code}&utm_source=e2e`, { waitUntil: "load" });
    assert.match(res.headers()["x-nextjs-cache"] ?? "", /HIT|STALE/, "event page came from the cache");
    await page.waitForFunction(() => document.cookie.includes("nlz_ref_code="), null, { timeout: 10000 });
    await settle(page);
    await page.waitForTimeout(500);
    assert.equal(beacons.length, 1, "one touchpoint beacon");
    assert.deepEqual(await touches(), [{ touch_type: "PAGE_VIEW", utm_source: "e2e" }], "one PAGE_VIEW touchpoint recorded");
    await page.reload({ waitUntil: "load" });
    await settle(page);
    await page.waitForTimeout(500);
    assert.equal(beacons.length, 1, "reload in the same session sends no second beacon");
    assert.equal((await touches()).length, 1);
    console.log("  ✔ cached event page + ?ref -> 1 beacon per session");

    const book = page.locator('[data-testid="book-link"]:visible').first();
    await page.waitForFunction(
      (c) => [...document.querySelectorAll('[data-testid="book-link"]')].some((a) => a.getAttribute("href")?.includes(`ref=${c}`)),
      code,
      { timeout: 10000 }
    );
    await book.click();
    await page.waitForURL(new RegExp(`/events/${EVENT_SLUG}/book\\?.*ref=${code}`), { timeout: 15000 });
    await page.getByTestId("ticket-picker").waitFor({ timeout: 20000 });
    await page.getByTestId("picker-tier-tier-tide-ga").click();
    await page.waitForFunction(() => !/…/.test(document.querySelector('[data-testid="picker-total"]')?.textContent ?? "…"), null, {
      timeout: 15000
    });
    await page.getByTestId("picker-continue").click();
    const otp = page.getByTestId("checkout-otp-phone-input");
    const pay = page.getByTestId("checkout-pay");
    await otp.or(pay).first().waitFor({ timeout: 20000 });
    if (await otp.isVisible().catch(() => false)) {
      await passOtpGate(page, "checkout-otp", "+919876500001"); // QA attendee (synthetic OTP in preview)
    }
    await page.waitForURL(/\/checkout\/ticket\/[^/?#]+/, { timeout: 30000 });
    const bookingId = decodeURIComponent(new URL(page.url()).pathname.split("/").pop());

    const attr = await db.query("SELECT promoter_id, attribution_source FROM referral_attributions WHERE booking_id = $1", [bookingId]);
    assert.equal(attr.rows[0]?.promoter_id, promoterId, "booking attributed to the ?ref creator");
    const bk = await db.query("SELECT promoter_id FROM bookings WHERE id = $1", [bookingId]);
    assert.equal(bk.rows[0]?.promoter_id, promoterId);
    console.log(`  ✔ booking ${bookingId} attributed to ${code} (${attr.rows[0].attribution_source})`);
  } finally {
    await ctx.close();
  }
}

async function otpLoginCookie(phone) {
  const req = await (
    await fetch(`${BASE_URL}/api/auth/otp/request`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: BASE_URL },
      body: JSON.stringify({ phone, countryCode: "+91", purpose: "LOGIN" })
    })
  ).json();
  assert.ok(req.previewSyntheticOtp, `synthetic OTP for ${phone}`);
  const ver = await fetch(`${BASE_URL}/api/auth/otp/verify`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: BASE_URL },
    body: JSON.stringify({ challengeId: req.challengeId, code: req.previewSyntheticOtp })
  });
  assert.equal(ver.status, 200);
  const sc = ver.headers.get("set-cookie") ?? "";
  assert.match(sc, /nlz_si=1/, "sign-in sets the nlz_si hint");
  return `nlz_session=${sc.match(/nlz_session=([^;]+)/)[1]}`;
}

async function editRevalidates(cookie, orgId) {

  const before = await fetch(`${BASE_URL}/c/goa`);
  await before.text();
  const again = await fetch(`${BASE_URL}/c/goa`);
  assert.match(again.headers.get("x-nextjs-cache") ?? "", /HIT|STALE/, "/c/goa is cached");
  const title = `ZCB Revalidation Night ${crypto.randomBytes(3).toString("hex")}`;
  assert.doesNotMatch(await again.text(), new RegExp(title));

  const start = new Date(Date.now() + 20 * 86400_000);
  const res = await fetch(`${BASE_URL}/api/organiser/events`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie, Origin: BASE_URL },
    body: JSON.stringify({
      organizationId: orgId,
      title,
      category: "nightlife",
      citySlug: "goa",
      venueSlug: "vagator-ridge-goa",
      startsAt: start.toISOString(),
      endsAt: new Date(start.getTime() + 4 * 3600_000).toISOString(),
      dateLabel: "In three weeks",
      summary: "Created by the zero-cost-browsing e2e to check catalogue revalidation.",
      lifecycleStatus: "PUBLISHED",
      visibility: "PUBLIC",
      tiers: [{ sectionId: "sec-meadow", name: "Entry", description: "General entry", priceInr: 499, totalQuota: 50, maxPerOrder: 4 }]
    })
  });
  const saved = await res.json();
  assert.ok(res.status === 201 || res.status === 200, `event saved: ${JSON.stringify(saved).slice(0, 200)}`);

  // revalidateTag/revalidatePath: the very next request regenerates
  let seen = false;
  for (let i = 0; i < 5 && !seen; i++) {
    seen = new RegExp(title).test(await (await fetch(`${BASE_URL}/c/goa`)).text());
    if (!seen) await new Promise((r) => setTimeout(r, 500));
  }
  assert.ok(seen, "new event visible on the cached city page right after the write");
  const detail = await fetch(`${BASE_URL}/api/events/${saved.event.slug}`);
  assert.equal(detail.status, 200, "public detail API serves the new event");
  console.log("  ✔ organiser publish -> /c/goa shows it on the next request (revalidateTag/revalidatePath)");
  return saved.event.id;
}

const PROFILE_URL = (orgId) => `${BASE_URL}/api/organiser/organizations/${orgId}/payment-profile`;

async function run() {
  const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const browser = await launchPortableChromium();
  // QA organiser owner of the seed events' organisation (same identity the checkout suites use).
  const cookie = await otpLoginCookie("+919876500005");
  const { rows } = await db.query("SELECT organization_id FROM events WHERE slug = $1", [EVENT_SLUG]);
  const orgId = rows[0].organization_id;
  const headers = { Cookie: cookie, Origin: BASE_URL, "Content-Type": "application/json" };
  const original = (await (await fetch(PROFILE_URL(orgId), { headers })).json()).profile ?? { upiEnabled: false };
  try {
    // Checkout needs a payment-ready organiser (earlier suites may have changed it).
    const put = await fetch(PROFILE_URL(orgId), {
      method: "PUT",
      headers,
      body: JSON.stringify({ upiEnabled: true, upiId: "nightlifez.zcb@ybl", payeeDisplayName: "Nightlifez Originals" })
    });
    assert.equal(put.status, 200, await put.text());

    console.log("city picker flow");
    await cityPicker(browser);
    console.log("?ref= attribution on a cached event page");
    await refAttribution(browser, db);
    console.log("catalogue edit -> revalidation");
    const createdId = await editRevalidates(cookie, orgId);
    // keep the catalogue as other suites expect it
    await db.query("UPDATE events SET lifecycle_status = 'CANCELLED' WHERE id = $1", [createdId]);
    console.log("e2e-zero-cost-browsing: all passed");
  } finally {
    await fetch(PROFILE_URL(orgId), {
      method: "PUT",
      headers,
      body: JSON.stringify({
        upiEnabled: Boolean(original.upiEnabled),
        upiId: original.upiId ?? undefined,
        payeeDisplayName: original.payeeDisplayName ?? undefined,
        paymentInstructions: original.paymentInstructions ?? undefined
      })
    }).catch(() => {});
    await browser.close();
    await db.end();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
