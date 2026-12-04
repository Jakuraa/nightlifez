import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";

const BASE_URL = process.env.E2E_BASE_URL ?? "http://127.0.0.1:3105";
const SHOTS_DIR = process.env.E2E_SHOTS_DIR || "";

async function otpLoginCookies(phone) {
  const reqRes = await fetch(`${BASE_URL}/api/auth/otp/request`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone, countryCode: "+91", purpose: "LOGIN" })
  });
  const reqJson = await reqRes.json();
  assert.equal(reqRes.status, 200, `OTP request failed for ${phone}: ${JSON.stringify(reqJson)}`);
  assert.ok(reqJson.previewSyntheticOtp, `Expected previewSyntheticOtp for QA ${phone}`);

  const verRes = await fetch(`${BASE_URL}/api/auth/otp/verify`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ challengeId: reqJson.challengeId, code: reqJson.previewSyntheticOtp })
  });
  assert.equal(verRes.status, 200, `OTP verify failed for ${phone}`);
  const setCookie = verRes.headers.get("set-cookie") ?? "";
  const match = setCookie.match(/nlz_session=([^;]+)/);
  assert.ok(match, `Expected nlz_session cookie for ${phone}`);
  const session = await verRes.json();
  return { cookie: `nlz_session=${match[1]}`, session };
}

async function api(method, route, cookie, body) {
  const res = await fetch(`${BASE_URL}${route}`, {
    method,
    headers: {
      ...(cookie ? { Cookie: cookie } : {}),
      ...(body !== undefined ? { "Content-Type": "application/json" } : {})
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {})
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, json };
}

async function runApiMatrix() {
  const roles = {
    attendee: await otpLoginCookies("+919876500001"),
    superAdmin: await otpLoginCookies("+919876500002"),
    supportAgent: await otpLoginCookies("+919876500003"),
    financeOps: await otpLoginCookies("+919876500004"),
    orgOwner: await otpLoginCookies("+919876500005"),
    venueMgr: await otpLoginCookies("+919876500006"),
    checkinStaff: await otpLoginCookies("+919876500007"),
    platformOps: await otpLoginCookies("+919876500008"),
    orgAdmin: await otpLoginCookies("+919876500009"),
    eventMgr: await otpLoginCookies("+919876500010"),
    boxOffice: await otpLoginCookies("+919876500011")
  };

  // 1. Unauthenticated access checks
  for (const route of [
    ["GET", "/api/admin/overview"],
    ["POST", "/api/admin/roles"],
    ["POST", "/api/admin/flags"],
    ["POST", "/api/admin/cities"],
    ["POST", "/api/admin/settlements"],
    ["POST", "/api/admin/moderate"],
    ["POST", "/api/admin/notifications"],
    ["GET", "/api/organiser/overview"],
    ["GET", "/api/organiser/approvals"],
    ["GET", "/api/organiser/payments"],
    ["GET", "/api/venue-portal"],
    ["GET", "/api/staff/events"],
    ["GET", "/api/bookings"],
    ["GET", "/api/refunds"],
    ["GET", "/api/support"]
  ]) {
    const r = await api(route[0], route[1], null, route[0] === "POST" ? {} : undefined);
    assert.equal(r.status, 401, `Expected 401 for unauth ${route[0]} ${route[1]}, got ${r.status}`);
  }

  // 2. Attendee forbidden from all elevated consoles
  for (const [m, p, b] of [
    ["GET", "/api/admin/overview"],
    ["POST", "/api/admin/roles", { userId: "usr-attendee-demo", role: "platform_super_admin" }],
    ["GET", "/api/organiser/overview"],
    ["GET", "/api/venue-portal"],
    ["GET", "/api/staff/events"]
  ]) {
    const r = await api(m, p, roles.attendee.cookie, b);
    assert.equal(r.status, 403, `Expected 403 for attendee ${m} ${p}, got ${r.status}`);
  }

  // 3. Platform role separation checks
  const saOverview = await api("GET", "/api/admin/overview", roles.superAdmin.cookie);
  assert.equal(saOverview.status, 200);
  assert.ok(saOverview.json.users.length > 0);
  assert.ok(saOverview.json.featureFlags.length > 0);

  const supOverview = await api("GET", "/api/admin/overview", roles.supportAgent.cookie);
  assert.equal(supOverview.status, 200);
  assert.equal(supOverview.json.users.length, 0, "support_agent must not receive full users directory");
  assert.equal(supOverview.json.ledger.length, 0, "support_agent must not receive financial ledger");
  assert.equal(supOverview.json.settlements.length, 0, "support_agent must not receive settlements");
  assert.equal(supOverview.json.featureFlags.length, 0, "support_agent must not receive featureFlags");
  assert.equal((await api("POST", "/api/admin/roles", roles.supportAgent.cookie, { userId: "usr-attendee-demo", role: "platform_super_admin" })).status, 403);
  assert.equal((await api("POST", "/api/admin/settlements", roles.supportAgent.cookie, { organizationId: "org-nightlifez-originals", periodLabel: "Test" })).status, 403);
  assert.equal((await api("POST", "/api/admin/flags", roles.supportAgent.cookie, { key: "x", enabled: true })).status, 403);

  const finOverview = await api("GET", "/api/admin/overview", roles.financeOps.cookie);
  assert.equal(finOverview.status, 200);
  assert.equal(finOverview.json.users.length, 0, "finance_ops must not receive users PII");
  assert.equal(finOverview.json.supportCases.length, 0, "finance_ops must not receive supportCases");
  assert.equal((await api("POST", "/api/admin/roles", roles.financeOps.cookie, { userId: "usr-attendee-demo", role: "platform_super_admin" })).status, 403);
  assert.equal((await api("PATCH", "/api/support", roles.financeOps.cookie, { id: "case-1", status: "RESOLVED" })).status, 403);

  const opsOverview = await api("GET", "/api/admin/overview", roles.platformOps.cookie);
  assert.equal(opsOverview.status, 200);
  assert.equal(opsOverview.json.ledger.length, 0, "platform_operations must not receive ledger");
  assert.equal(opsOverview.json.settlements.length, 0, "platform_operations must not receive settlements");
  assert.equal((await api("POST", "/api/admin/roles", roles.platformOps.cookie, { userId: "usr-attendee-demo", role: "platform_super_admin" })).status, 403);
  assert.equal((await api("POST", "/api/admin/settlements", roles.platformOps.cookie, { organizationId: "org-nightlifez-originals", periodLabel: "Test" })).status, 403);

  // 4. Role grant + revoke via /api/admin/roles
  const grantRes = await api("POST", "/api/admin/roles", roles.superAdmin.cookie, {
    userId: "usr-attendee-demo",
    role: "support_agent"
  });
  assert.equal(grantRes.status, 201);
  const revokeRes = await api(
    "DELETE",
    `/api/admin/roles?assignmentId=${encodeURIComponent(grantRes.json.assignment.id)}`,
    roles.superAdmin.cookie
  );
  assert.equal(revokeRes.status, 200);

  // 5. Organiser cross-org & empty-org isolation + event_manager event isolation
  assert.equal((await api("POST", "/api/organiser/events", roles.orgAdmin.cookie, { organizationId: "" })).status, 400);
  assert.equal(
    (await api("POST", "/api/organiser/staff", roles.orgAdmin.cookie, { email: "x@nightlifez.test", role: "checkin_staff" })).status,
    400
  );
  // orgAdmin belongs ONLY to org-harbor-collective; blocked from org-nightlifez-originals
  assert.equal(
    (await api("GET", "/api/organiser/payments?organizationId=org-nightlifez-originals", roles.orgAdmin.cookie)).status,
    403
  );
  assert.equal(
    (await api("GET", "/api/organiser/events/evt-solstice-2026/guests/export", roles.orgAdmin.cookie)).status,
    403
  );

  // event_manager (usr-event-manager) is scoped ONLY to evt-solstice-2026 in org-nightlifez-originals
  assert.equal(
    (await api("GET", "/api/organiser/events/evt-solstice-2026/guests/export", roles.eventMgr.cookie)).status,
    200
  );
  assert.equal(
    (await api("GET", "/api/organiser/events/evt-southern-cipher-2026/guests/export", roles.eventMgr.cookie)).status,
    403,
    "event_manager must be blocked from sibling event in same org"
  );
  assert.equal(
    (await api("GET", "/api/organiser/payments?organizationId=org-nightlifez-originals", roles.eventMgr.cookie)).status,
    403
  );
  const emOverview = await api("GET", "/api/organiser/overview", roles.eventMgr.cookie);
  assert.equal(emOverview.status, 200);
  assert.ok(emOverview.json.events.every((e) => e.id === "evt-solstice-2026"), "event_manager overview must only return assigned event");
  assert.equal(emOverview.json.settlements.length, 0, "event_manager must not see org settlements");

  // 6. Venue Manager & Staff isolation
  const vpRes = await api("GET", "/api/venue-portal", roles.venueMgr.cookie);
  assert.equal(vpRes.status, 200);
  assert.ok(vpRes.json.venues.every((v) => v.slug === "skyline-amphitheatre-bengaluru"));
  assert.equal(
    (await api("PATCH", "/api/venue-portal", roles.venueMgr.cookie, {
      slug: "banyan-courtyard-coimbatore",
      headline: "Hijacked Venue"
    })).status,
    403
  );

  // checkin_staff (evt-solstice-2026) cannot do boxoffice on evt-solstice-2026
  assert.equal(
    (await api("POST", "/api/staff/boxoffice/issue", roles.checkinStaff.cookie, {
      eventId: "evt-solstice-2026",
      tierId: "tier-solstice-ga",
      fullName: "Walk In",
      email: "walkin@nightlifez.test"
    })).status,
    403
  );
  // box_office (evt-southern-cipher-2026) cannot lookup evt-solstice-2026
  assert.equal(
    (await api("GET", "/api/staff/lookup?eventId=evt-solstice-2026", roles.boxOffice.cookie)).status,
    403
  );

  // 7. Guest booking cancellation & refund IDOR prevention
  const guestCreate = await api("POST", "/api/bookings", null, {
    eventSlug: "southern-cipher-live-coimbatore-2026",
    attendeeName: "Guest Cancel Test",
    attendeeEmail: "guestcancel@nightlifez.test",
    items: [{ tierId: "tier-indie-ga", quantity: 1 }]
  });
  assert.equal(guestCreate.status, 201);
  const guestId = guestCreate.json.booking.id;

  // Unauthenticated cancel without wallet cookie MUST fail 401
  assert.equal((await api("POST", `/api/bookings/${guestId}/cancel`, null, {})).status, 401);
  // Different attendee MUST fail 403/401
  assert.equal((await api("POST", `/api/bookings/${guestId}/cancel`, roles.attendee.cookie, {})).status, 401);
  // Unauthenticated refund request without wallet cookie MUST fail 401
  assert.equal(
    (await api("POST", "/api/refunds", null, { bookingId: guestId, reason: "Unauthorized refund attempt" })).status,
    401
  );

  console.log("All 11-role HTTP API boundary & IDOR checks passed.");
}

async function runBrowserFlows() {
  const browser = await chromium.launch({
    executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    headless: true
  });
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();

    // Super Admin console journey
    await page.goto(`${BASE_URL}/account`, { waitUntil: "networkidle" });
    await page.locator("#nlz-phone-input").fill("9876500002");
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    const adminOtp = await page.getByTestId("preview-synthetic-otp").innerText();
    await page.locator("#nlz-otp-input").fill(adminOtp.trim());
    await page.getByRole("button", { name: "Verify & Continue", exact: true }).click();
    await page.getByText(/Nikhil Verma/i).waitFor({ timeout: 10000 });
    await page.getByRole("button", { name: /Platform Console/i }).click();
    await page.waitForURL("**/admin");
    await page.getByText(/Governance, Moderation, Finance & Audit Console/i).waitFor({ timeout: 10000 });
    if (SHOTS_DIR) await page.screenshot({ path: path.join(SHOTS_DIR, "qa-admin-kpis.png") });

    await page.getByRole("button", { name: /^users$/i }).click();
    await page.getByRole("button", { name: /Grant Role/i }).waitFor({ timeout: 5000 });
    if (SHOTS_DIR) await page.screenshot({ path: path.join(SHOTS_DIR, "qa-admin-users.png") });

    // Venue Portal journey
    await page.goto(`${BASE_URL}/account`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Sign Out", exact: true }).click();
    await page.locator("#nlz-phone-input").waitFor({ timeout: 10000 });
    await page.locator("#nlz-phone-input").fill("9876500006");
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    const venueOtp = await page.getByTestId("preview-synthetic-otp").innerText();
    await page.locator("#nlz-otp-input").fill(venueOtp.trim());
    await page.getByRole("button", { name: "Verify & Continue", exact: true }).click();
    await page.getByRole("button", { name: /Venue Portal/i }).click();
    await page.waitForURL("**/venue-portal");
    await page.getByText(/Configured Sections/i).waitFor({ timeout: 10000 });
    if (SHOTS_DIR) await page.screenshot({ path: path.join(SHOTS_DIR, "qa-venue-portal.png") });

    // Staff & Box Office journey
    await page.goto(`${BASE_URL}/account`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Sign Out", exact: true }).click();
    await page.locator("#nlz-phone-input").waitFor({ timeout: 10000 });
    await page.locator("#nlz-phone-input").fill("9876500011");
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    const boxOtp = await page.getByTestId("preview-synthetic-otp").innerText();
    await page.locator("#nlz-otp-input").fill(boxOtp.trim());
    await page.getByRole("button", { name: "Verify & Continue", exact: true }).click();
    await page.getByRole("button", { name: /Box Office/i }).click();
    await page.waitForURL("**/staff");
    await page.getByText(/Gate Verification & Offline Sync/i).waitFor({ timeout: 10000 });
    if (SHOTS_DIR) await page.screenshot({ path: path.join(SHOTS_DIR, "qa-staff-boxoffice.png") });

    // Trips & Memberships pages render cleanly
    await page.goto(`${BASE_URL}/trips`, { waitUntil: "networkidle" });
    await page.getByText(/Curated Group Trips/i).waitFor({ timeout: 10000 });
    await page.goto(`${BASE_URL}/memberships`, { waitUntil: "networkidle" });
    await page.getByText(/Memberships & Private Communities/i).waitFor({ timeout: 10000 });

    console.log("Playwright full role & portal browser flows passed.");
  } finally {
    await browser.close();
  }
}

await runApiMatrix();
await runBrowserFlows();
