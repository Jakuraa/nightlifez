/**
 * R2 organiser customer workspace e2e (spec docs/PHASE2_MASTER_SPEC.md §15 T20).
 *
 *   E2E_BASE_URL=http://127.0.0.1:3100 \
 *   E2E_DATABASE_URL=postgres://…@127.0.0.1/<db the server uses>   (local only; seeds synthetic customers)
 *   node tests/e2e-organiser-customers.mjs
 *
 * Owner (Meera, 9876500005) at 1440x900, 820x1180, 844x390 and 360x800: open the customers tab by
 * deep link, search, filter, open a customer's history and timeline, page, export (CSV is
 * formula-safe and contains no other org's data). Event manager (Rohan, 9876500010; scoped to one
 * event): masked contact, no export, no UTR. Box office: 403. Unauthenticated: 401. Cross-tenant: 403.
 * All data is synthetic. On a Preview (E2E_VERCEL_SHARE_URL) seeding is skipped and only
 * read-only checks against existing synthetic data run.
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import pg from "pg";
import { launchPortableChromium } from "./e2e-browser.mjs";

const BASE_URL = process.env.E2E_BASE_URL || "http://127.0.0.1:3100";
const SHOTS = process.env.E2E_SCREENSHOT_DIR || "";
const SHARE_URL = process.env.E2E_VERCEL_SHARE_URL?.trim() || "";
const DB_URL = process.env.E2E_DATABASE_URL?.trim() || (SHARE_URL ? "" : process.env.DATABASE_URL?.trim() || "");
const UI_TIMEOUT = SHARE_URL ? 45000 : 15000;
const ORG = "org-nightlifez-originals";
const EVENT = "evt-solstice-2026";
if (DB_URL && !["127.0.0.1", "localhost"].includes(new URL(DB_URL).hostname)) throw new Error("E2E_DATABASE_URL must be local");

const VIEWPORTS = [
  { name: "1440x900", width: 1440, height: 900 },
  { name: "820x1180", width: 820, height: 1180 },
  { name: "844x390", width: 844, height: 390 },
  { name: "360x800", width: 360, height: 800 }
];
const UNIQ = crypto.randomBytes(3).toString("hex");
const PREFIX = `E2E CRM ${UNIQ}`;
let checks = 0;
const ok = (msg) => {
  checks += 1;
  console.log(`  ✓ ${msg}`);
};

async function shot(page, name) {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS, `customers-${name}.png`), fullPage: false });
}

async function seed() {
  // The server bootstraps its schema and seed data lazily on the first database request.
  const warm = await fetch(`${BASE_URL}/api/events`);
  assert.equal(warm.status, 200, "warm-up /api/events");
  const pool = new pg.Pool({ connectionString: DB_URL });
  try {
    const ev = (await pool.query("SELECT id, slug, title FROM events WHERE id = $1", [EVENT])).rows[0];
    assert.ok(ev, `seeded event ${EVENT} exists`);
    const rows = [
      // name, phone, status, total, submittedRef, daysAgo
      [`${PREFIX} Verified`, "+9188" + UNIQ.replace(/\D/g, "1").padEnd(8, "1").slice(0, 8), "CONFIRMED", 2998, null, 2],
      [`${PREFIX} Awaiting`, "+9177" + UNIQ.replace(/\D/g, "2").padEnd(8, "2").slice(0, 8), "AWAITING_PAYMENT_VERIFICATION", 1499, `UTR${UNIQ}0001`, 1],
      [`=cmd|' /C calc'!A0 ${PREFIX}`, "+9166" + UNIQ.replace(/\D/g, "3").padEnd(8, "3").slice(0, 8), "CONFIRMED", 1499, null, 3]
    ];
    for (const [name, phone, status, total, ref, daysAgo] of rows) {
      await pool.query(
        `INSERT INTO bookings (id, reference_code, attendee_email, attendee_name, attendee_phone, event_id, event_slug, event_title,
           venue_name, date_label, subtotal_inr, discount_inr, convenience_fee_inr, gst_inr, total_inr, status, payment_status,
           payment_channel, organization_id, payment_submitted_at, payment_submitted_ref, created_at)
         VALUES ($1,$2,'',$3,$4,$5,$6,$7,'Skyline','Sat',$8,0,0,0,$8,$9,'PENDING','ORGANISER_UPI',$10,
           CASE WHEN $11::text IS NULL THEN NULL ELSE NOW() - make_interval(days => $12) END, $11, NOW() - make_interval(days => $12))`,
        [`bk-e2e-crm-${UNIQ}-${crypto.randomBytes(3).toString("hex")}`, `E2E${crypto.randomBytes(4).toString("hex").toUpperCase()}`,
          name, phone, ev.id, ev.slug, ev.title, total, status, ORG, ref, daysAgo]
      );
    }
    // Enough extra customers for a second page.
    await pool.query(
      `INSERT INTO bookings (id, reference_code, attendee_email, attendee_name, attendee_phone, event_id, event_slug, event_title,
         venue_name, date_label, subtotal_inr, discount_inr, convenience_fee_inr, gst_inr, total_inr, status, payment_status,
         payment_channel, organization_id, created_at)
       SELECT 'bk-e2e-crm-' || $1 || '-p' || g, 'E2EP' || $1 || g, '', $2 || ' Page ' || g, '+9155' || lpad(g::text, 8, '0'),
         $3, $4, $5, 'Skyline', 'Sat', 999, 0, 0, 0, 999, 'CONFIRMED', 'CONFIRMED', 'ORGANISER_UPI', $6, NOW() - make_interval(hours => g)
       FROM generate_series(1, 30) g`,
      [UNIQ, PREFIX, ev.id, ev.slug, ev.title, ORG]
    );
    await pool.query("TRUNCATE rate_limits").catch(() => undefined);
  } finally {
    await pool.end();
  }
}

async function newContext(browser, viewport) {
  const ctx = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height } });
  ctx.setDefaultNavigationTimeout(60000);
  if (SHARE_URL) {
    const p = await ctx.newPage();
    await p.goto(SHARE_URL, { waitUntil: "domcontentloaded" });
    await p.close();
  }
  return ctx;
}

async function login(page, phone) {
  await page.goto(`${BASE_URL}/account`, { waitUntil: "networkidle" });
  await page.locator("#nlz-phone-input").fill(phone);
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  const otp = await page.getByTestId("preview-synthetic-otp").innerText();
  await page.locator("#nlz-otp-input").fill(otp.trim());
  await page.getByRole("button", { name: "Verify & Continue", exact: true }).click();
  await page.getByText(/Sign Out/i).waitFor({ timeout: UI_TIMEOUT });
}

async function openCustomers(page) {
  await page.goto(`${BASE_URL}/organiser?org=${ORG}&section=customers`, { waitUntil: "networkidle" });
  await page.getByTestId("customers-panel").waitFor({ timeout: UI_TIMEOUT });
  await page.getByTestId("customers-total").waitFor({ timeout: UI_TIMEOUT });
}

async function search(page, q) {
  await page.getByTestId("customers-search").fill(q);
  await page.getByTestId("customers-apply").click();
  await page.waitForResponse((r) => r.url().includes("/api/organiser/customers?") && r.url().includes("q="), { timeout: UI_TIMEOUT });
  await page.getByTestId("customers-total").waitFor();
}

async function noHorizontalOverflow(page, where) {
  const { sw, iw } = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
  assert.ok(sw <= iw + 1, `${where}: no horizontal page overflow (${sw} > ${iw})`);
}

async function run() {
  if (DB_URL) {
    await seed();
    ok(`seeded synthetic customers "${PREFIX} …" (local DB)`);
  }
  const browser = await launchPortableChromium();
  try {
    // ── Owner ────────────────────────────────────────────────────────────────────────────
    const ownerCtx = await newContext(browser, VIEWPORTS[0]);
    const page = await ownerCtx.newPage();
    await login(page, "9876500005");
    for (const vp of VIEWPORTS) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await openCustomers(page);
      await page.getByTestId("customers-metrics").waitFor({ timeout: UI_TIMEOUT });
      const top = await page.getByTestId("customers-panel").evaluate((el) => el.getBoundingClientRect().top);
      assert.ok(top >= 0 && top < vp.height / 2, `${vp.name}: deep link scrolls the panel into view (top ${top})`);
      const mobile = vp.width < 768;
      const rowSel = mobile ? "customer-card" : "customer-row";
      assert.ok(await page.getByTestId("customers-export-customers").isVisible(), `${vp.name}: owner sees export`);
      await noHorizontalOverflow(page, vp.name);
      if (DB_URL) {
        await search(page, `${PREFIX} Awaiting`);
        assert.match(await page.getByTestId("customers-total").innerText(), /^1–1 of 1 customers$/);
        const row = page.getByTestId(rowSel).first();
        assert.match(await row.innerText(), /UTR submitted — not verified/, `${vp.name}: UTR-only is not shown as paid`);
        await row.click();
        const detail = page.getByTestId("customers-detail");
        await detail.waitFor({ timeout: UI_TIMEOUT });
        await page.getByTestId("customers-detail-timeline").waitFor({ timeout: UI_TIMEOUT });
        const text = await detail.innerText();
        assert.match(text, new RegExp(`UTR${UNIQ}0001`), `${vp.name}: owner sees the UTR`);
        assert.match(text, /UTR submitted — not verified/);
        assert.doesNotMatch(text, /Payment verified by organiser/);
        const close = page.getByTestId("customers-detail-close");
        const box = await close.boundingBox();
        assert.ok(box && box.width >= 44 && box.height >= 44, `${vp.name}: close target ≥ 44px`);
        await shot(page, `owner-detail-${vp.name}`);
        await close.click();
        await detail.waitFor({ state: "detached" });
        ok(`${vp.name}: owner search → detail (UTR, timeline) → close`);

        await search(page, PREFIX);
        const total = await page.getByTestId("customers-total").innerText();
        assert.match(total, /^1–25 of 33 customers$/, `${vp.name}: ${total}`);
        await page.getByTestId("customers-next").click();
        await page.waitForFunction(() => /^26–33 of 33/.test(document.querySelector('[data-testid="customers-total"]')?.textContent ?? ""), null, { timeout: UI_TIMEOUT });
        ok(`${vp.name}: pagination 25 + 8 of 33`);
        await page.getByTestId("customers-filter-payment").selectOption("AWAITING_VERIFICATION");
        await page.getByTestId("customers-apply").click();
        await page.waitForFunction(() => /^1–1 of 1/.test(document.querySelector('[data-testid="customers-total"]')?.textContent ?? ""), null, { timeout: UI_TIMEOUT });
        await page.getByTestId("customers-reset").click();
        ok(`${vp.name}: payment-status filter and reset`);
      } else {
        assert.ok((await page.getByTestId(rowSel).count()) > 0 || (await page.getByTestId("customers-empty").count()) > 0);
        ok(`${vp.name}: owner list renders`);
      }
      await shot(page, `owner-${vp.name}`);
    }

    // Export through the authenticated session: formula-safe, own org only, no-store.
    const qs = new URLSearchParams({ organizationId: ORG, ...(DB_URL ? { q: PREFIX } : {}) });
    const exp = await page.request.get(`${BASE_URL}/api/organiser/customers/export?${qs}`);
    assert.equal(exp.status(), 200);
    assert.equal(exp.headers()["cache-control"], "no-store");
    const csv = await exp.text();
    assert.match(csv.split("\r\n")[0], /^"CustomerId","Name","Phone"/);
    if (DB_URL) {
      assert.equal(csv.trimEnd().split("\r\n").length, 34, "header + 33 customers");
      assert.ok(csv.includes(`"'=cmd|' /C calc'!A0 ${PREFIX}"`), "formula cell neutralised");
    }
    const pexp = await page.request.get(`${BASE_URL}/api/organiser/customers/export?${qs}&type=purchases`);
    assert.equal(pexp.status(), 200);
    if (DB_URL) assert.ok((await pexp.text()).includes(`UTR${UNIQ}0001`), "owner purchase export carries UTR");
    ok("owner CSV exports: formula-safe, scoped, no-store");

    for (const ep of ["customers", "customers/metrics", "customers/export"]) {
      const r = await page.request.get(`${BASE_URL}/api/organiser/${ep}?organizationId=org-unauthorized-tenant`);
      assert.equal(r.status(), 403, `cross-tenant ${ep}`);
    }
    ok("cross-tenant: 403 on list, metrics, export");
    await ownerCtx.close();

    // ── Event manager (event-scoped) ─────────────────────────────────────────────────────
    const emCtx = await newContext(browser, VIEWPORTS[3]);
    const em = await emCtx.newPage();
    await login(em, "9876500010");
    await openCustomers(em);
    await em.getByTestId("customers-contact-masked-note").waitFor({ timeout: UI_TIMEOUT });
    assert.equal(await em.getByTestId("customers-export-customers").count(), 0, "no export for event manager");
    if (DB_URL) {
      await search(em, `${PREFIX} Awaiting`);
      const card = em.getByTestId("customer-card").first();
      assert.match(await card.innerText(), /•••••/, "phone masked");
      await card.click();
      const d = em.getByTestId("customers-detail");
      await d.waitFor({ timeout: UI_TIMEOUT });
      await em.getByTestId("customers-detail-timeline").waitFor({ timeout: UI_TIMEOUT });
      assert.doesNotMatch(await d.innerText(), new RegExp(`UTR${UNIQ}0001`), "event manager never sees the UTR");
    }
    await shot(em, "event-manager-360x800");
    const emExp = await em.request.get(`${BASE_URL}/api/organiser/customers/export?organizationId=${ORG}`);
    assert.equal(emExp.status(), 403);
    ok("event manager: masked contact, no UTR, export 403");
    await emCtx.close();

    // ── Box office, unauthenticated ──────────────────────────────────────────────────────
    const boCtx = await newContext(browser, VIEWPORTS[3]);
    const bo = await boCtx.newPage();
    await login(bo, "9876500011");
    const boRes = await bo.request.get(`${BASE_URL}/api/organiser/customers?organizationId=${ORG}`);
    assert.equal(boRes.status(), 403);
    await boCtx.close();
    const anonCtx = await newContext(browser, VIEWPORTS[3]);
    const anon = await anonCtx.request.get(`${BASE_URL}/api/organiser/customers?organizationId=${ORG}`);
    assert.equal(anon.status(), 401);
    await anonCtx.close();
    ok("box office 403, unauthenticated 401");
  } finally {
    await browser.close();
  }
  console.log(`PASS — ${checks} checks (organiser customers)${SHOTS ? `. Screenshots: ${SHOTS}` : ""}`);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
