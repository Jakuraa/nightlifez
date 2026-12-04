import assert from "node:assert/strict";
import http from "node:http";
import { launchPortableChromium } from "./e2e-browser.mjs";

// Public legal pages must be crawlable by Meta and search engines on every host:
// HTTP 200 without redirects, no auth wall, canonical nightlifez.com URL, responsive layout.
const BASE_URL = process.env.E2E_BASE_URL ?? "http://127.0.0.1:3100";

const LEGAL_PAGES = [
  { path: "/privacy", heading: /Privacy Policy/i, mustContain: ["Digital Personal Data Protection Act", "WhatsApp", "Data Protection Board"] },
  { path: "/terms", heading: /Terms of Service/i, mustContain: ["Direct UPI", "UTR"] },
  { path: "/data-deletion", heading: /Delete your nightlifez data/i, mustContain: ["What we may keep", "Confirmation"] }
];

// Requests the page from BASE_URL while presenting `hostname` as the Host header, so host-based
// routing (public / partner / admin) is exercised without needing DNS for *.localhost.
function getAsHost(hostname, path, headers = {}) {
  const base = new URL(BASE_URL);
  return new Promise((resolve, reject) => {
    const req = http.request(
      { hostname: base.hostname, port: base.port, path, method: "GET", headers: { ...headers, host: `${hostname}:${base.port}` } },
      (res) => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => (body += chunk));
        res.on("end", () => resolve({ status: res.statusCode, location: res.headers.location ?? "", body }));
      }
    );
    req.on("error", reject);
    req.end();
  });
}

async function checkRawResponses() {
  for (const host of ["localhost", "partner.localhost", "admin.localhost"]) {
    for (const page of LEGAL_PAGES) {
      const res = await getAsHost(host, page.path, { "user-agent": "facebookexternalhit/1.1" });
      assert.equal(res.status, 200, `${host}${page.path} must return 200 without redirect (got ${res.status} ${res.location})`);
      const html = res.body;
      assert.match(html, new RegExp(`<link rel="canonical" href="https://nightlifez.com${page.path}"`), `${host}${page.path} canonical`);
      assert.doesNotMatch(html, /<meta name="robots" content="[^"]*noindex/i, `${host}${page.path} must be indexable`);
      for (const text of page.mustContain) {
        assert.ok(html.includes(text), `${host}${page.path} must mention "${text}"`);
      }
      console.log(`  ✓ ${host}${page.path} 200, canonical, indexable`);
    }
  }
  const legacy = await getAsHost("localhost", "/policies/privacy");
  assert.equal(legacy.status, 200, "legacy /policies/privacy keeps working");
  assert.match(legacy.body, /<link rel="canonical" href="https:\/\/nightlifez.com\/privacy"/);
  console.log("  ✓ /policies/privacy serves the canonical privacy policy");
}

async function checkRendering(browser) {
  for (const viewport of [{ width: 390, height: 844, label: "mobile" }, { width: 1366, height: 900, label: "desktop" }]) {
    const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height } });
    const page = await context.newPage();
    for (const legal of LEGAL_PAGES) {
      await page.goto(`${BASE_URL}${legal.path}`, { waitUntil: "networkidle" });
      assert.equal(new URL(page.url()).pathname, legal.path, `${legal.path} must not redirect in the browser`);
      await page.getByRole("heading", { level: 1, name: legal.heading }).waitFor({ timeout: 10000 });
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(overflow <= 1, `${legal.path} has horizontal overflow of ${overflow}px on ${viewport.label}`);
    }
    if (viewport.label === "desktop") {
      await page.goto(`${BASE_URL}/`, { waitUntil: "networkidle" });
      const footer = page.getByTestId("site-footer");
      for (const href of ["/privacy", "/terms", "/data-deletion"]) {
        assert.equal(await footer.locator(`a[href="${href}"]`).count(), 1, `footer links to ${href}`);
      }
    }
    await page.goto(`${BASE_URL}/account`, { waitUntil: "networkidle" });
    assert.ok((await page.locator('a[href="/privacy"]').count()) >= 1, "account screen links to /privacy");
    assert.ok((await page.locator('a[href="/terms"]').count()) >= 1, "account screen links to /terms");
    console.log(`  ✓ legal pages render without overflow and are linked (${viewport.label})`);
    await context.close();
  }
}

async function run() {
  console.log("Legal pages E2E");
  await checkRawResponses();
  const browser = await launchPortableChromium();
  try {
    await checkRendering(browser);
  } finally {
    await browser.close();
  }
  console.log("Legal pages E2E passed");
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
