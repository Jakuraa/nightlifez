import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import pg from "pg";
import { launchPortableChromium } from "./e2e-browser.mjs";

const BASE_URL = process.env.E2E_BASE_URL ?? "http://127.0.0.1:3100";
const SHOTS_DIR = process.env.E2E_SHOTS_DIR || "";
const TRACE_DIR = process.env.E2E_TRACE_DIR || "/tmp/nlz-e2e-traces";

function urlWithHost(baseUrl, newHostname) {
  const u = new URL(baseUrl);
  u.hostname = newHostname;
  return u.toString().replace(/\/$/, "");
}

async function saveShot(page, name) {
  if (!SHOTS_DIR) return;
  fs.mkdirSync(SHOTS_DIR, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS_DIR, name), fullPage: false });
}

async function loginOtpUi(page, origin, phone) {
  await page.goto(`${origin}/account`, { waitUntil: "networkidle" });
  await page.locator("#nlz-phone-input").fill(phone);
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  const otp = (await page.getByTestId("preview-synthetic-otp").innerText()).trim();
  await page.locator("#nlz-otp-input").fill(otp);
  await page.getByRole("button", { name: "Verify & Continue", exact: true }).click();
  await page.locator("main").getByRole("button", { name: /Sign Out/i }).waitFor({ timeout: 10000 });
}

async function run() {
  const browser = await launchPortableChromium();
  fs.mkdirSync(TRACE_DIR, { recursive: true });

  const localOrigin = urlWithHost(BASE_URL, "localhost");
  const adminOrigin = urlWithHost(BASE_URL, "admin.localhost");
  const partnerOrigin = urlWithHost(BASE_URL, "partner.localhost");

  // 1. Location Directory End-to-End (Search, Popular Tiles, A-Z, Empty State, Geo Denied & Granted, Locality Event Discovery)
  const locCtx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  await locCtx.tracing.start({ screenshots: true, snapshots: true });
  try {
    const page = await locCtx.newPage();
    await page.goto(localOrigin, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Select city" }).click();
    await page.getByTestId("location-directory-modal").waitFor({ timeout: 10000 });

    // Popular city tiles present
    await page.getByTestId("popular-city-bengaluru").waitFor();
    await page.getByTestId("popular-city-mumbai").waitFor();
    await page.getByTestId("popular-city-coimbatore").waitFor();
    await saveShot(page, "location-modal-popular.png");

    // A-Z navigation
    await page.getByTestId("az-letter-M").click();
    await page.getByTestId("location-results-grid").waitFor();

    // Empty state for unmatched query
    await page.getByTestId("location-search-input").fill("zzzzunlikelycity999");
    await page.getByTestId("location-empty-state").waitFor({ timeout: 10000 });

    // Search locality Indiranagar -> shows Bengaluru · Karnataka context -> selecting preserves event discovery
    await page.getByTestId("location-search-input").fill("Indiranagar");
    const indBtn = page.getByTestId("location-item-indiranagar-bengaluru");
    await indBtn.waitFor({ timeout: 10000 });
    await saveShot(page, "location-modal-search-indiranagar.png");
    await indBtn.click();

    // City choice lives in the path now (cached /c/<city> page), not ?city=.
    await page.waitForURL(/\/c\/indiranagar-bengaluru(?:$|[/?])/, { timeout: 10000 });
    await page.getByText(/Solstice Soundwave/i).first().waitFor({ timeout: 10000 });
    await saveShot(page, "location-locality-events-resolved.png");

    // Geolocation denied handling
    await page.getByRole("button", { name: "Select city" }).click();
    await page.getByTestId("use-current-location-btn").click();
    await page.getByTestId("location-geo-status").waitFor({ timeout: 10000 });

    // Geolocation granted -> resolves nearest Bengaluru market
    await locCtx.grantPermissions(["geolocation"], { origin: localOrigin });
    await locCtx.setGeolocation({ latitude: 12.9784, longitude: 77.6408 });
    await page.getByTestId("use-current-location-btn").click();
    await page.waitForURL(/\/c\/bengaluru(?:$|[/?])/, { timeout: 10000 });
  } catch (err) {
    await locCtx.tracing.stop({ path: path.join(TRACE_DIR, "location-failure-trace.zip") });
    throw err;
  } finally {
    await locCtx.close();
  }

  // 2. Host-Aware Architecture, Headers, Surface Isolation & Single-Use SSO Handoff
  const hostCtx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  await hostCtx.tracing.start({ screenshots: true, snapshots: true });
  try {
    const page = await hostCtx.newPage();

    // Verify admin.localhost rewrites / -> /admin and renders AdminHeader (and blocks partner API)
    await page.goto(adminOrigin, { waitUntil: "networkidle" });
    await page.getByTestId("admin-surface-header").waitFor({ timeout: 10000 });
    const partnerApiOnAdmin = await page.evaluate(async () => {
      const r = await fetch("/api/organiser/overview");
      return r.status;
    });
    assert.equal(partnerApiOnAdmin, 403, "Partner API must return 403 on admin host");

    // Verify partner.localhost rewrites / -> /organiser and renders PartnerHeader (and blocks admin API)
    await page.goto(partnerOrigin, { waitUntil: "networkidle" });
    await page.getByTestId("partner-surface-header").waitFor({ timeout: 10000 });
    const adminApiOnPartner = await page.evaluate(async () => {
      const r = await fetch("/api/admin/overview");
      return r.status;
    });
    assert.equal(adminApiOnPartner, 403, "Admin API must return 403 on partner host");

    // Sign in as Super Admin on public localhost, then click Open -> on Admin workspace (triggers cross-host SSO handoff)
    await loginOtpUi(page, localOrigin, "9876500002");
    await page.getByRole("button", { name: /Platform Console/i }).first().click();
    await page.waitForURL(/admin\.localhost.*\/admin/, { timeout: 10000 });
    await page.getByTestId("admin-surface-header").waitFor({ timeout: 10000 });
    await page.getByText(/Governance, Moderation, Finance & Audit Console/i).waitFor({ timeout: 10000 });
    await saveShot(page, "admin-host-header.png");

    // 3. Finance & Settlement E2E: UI = API = PostgreSQL = Audit Trail
    await page.getByRole("button", { name: /finance/i }).click();
    const cycleLabel = `E2E Cycle ${Date.now()}`;
    await page.getByLabel("Settlement period label").fill(cycleLabel);
    await page.getByRole("button", { name: /Settle NIGHTLIFEZ Originals/i }).click();
    await page.getByText(new RegExp(cycleLabel)).first().waitFor({ timeout: 10000 });
    await saveShot(page, "admin-settlement-reconciled.png");

    // Verify duplicate click with same cycle fails safely
    await page.getByRole("button", { name: /Settle NIGHTLIFEZ Originals/i }).click();
    await page.getByText(/already exists|no unsettled balance/i).first().waitFor({ timeout: 10000 });

    const adminOverview = await page.evaluate(async () => {
      const r = await fetch("/api/admin/overview");
      return r.json();
    });
    const createdBatch = adminOverview.settlements.find((s) => s.periodLabel === cycleLabel);
    assert.ok(createdBatch, "API overview must return newly created settlement batch");

    if (process.env.DATABASE_URL) {
      const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
      try {
        const dbSettle = await pool.query("SELECT * FROM settlements WHERE id = $1", [createdBatch.id]);
        assert.equal(dbSettle.rowCount, 1);
        assert.equal(Number(dbSettle.rows[0].net_payout_inr), createdBatch.netPayoutInr);
        const dbAudit = await pool.query(
          "SELECT * FROM audit_logs WHERE action = 'SETTLEMENT_CREATED' AND target_id = $1",
          [createdBatch.id]
        );
        assert.equal(dbAudit.rowCount, 1, "Settlement creation must record PostgreSQL audit log");
      } finally {
        await pool.end();
      }
    }

    // Verify Organizer OS on partner.localhost shows PartnerHeader + reconciled finance
    await loginOtpUi(page, partnerOrigin, "9876500005");
    await page.goto(`${partnerOrigin}/organiser`, { waitUntil: "networkidle" });
    await page.getByTestId("partner-surface-header").waitFor({ timeout: 10000 });
    await page.getByRole("button", { name: /finance & settlements/i }).click();
    await page.getByText(new RegExp(cycleLabel)).first().waitFor({ timeout: 10000 });
    await saveShot(page, "partner-host-finance.png");
  } catch (err) {
    await hostCtx.tracing.stop({ path: path.join(TRACE_DIR, "host-finance-failure-trace.zip") });
    throw err;
  } finally {
    await hostCtx.close();
  }

  await browser.close();
  console.log("Location directory, host-aware architecture, and financial reconciliation E2E passed.");
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
