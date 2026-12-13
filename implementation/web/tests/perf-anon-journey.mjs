#!/usr/bin/env node
/**
 * Anonymous browsing cost per journey (perf/zero-cost-browsing).
 *
 * Simulates JOURNEYS anonymous visitors (fresh browser context each, no cookies):
 *   1. "/"                       (full load)
 *   2. a city page               (/c/<city> if it exists, else /?city=<city>)
 *   3. the events list           (/c/<city>/events if it exists, else /events?city=<city>)
 *   4. scroll the list (a page of cards enters the viewport -> link prefetches)
 *   5-7. three event pages, opened by clicking cards (client navigation), back each time
 *
 * Counts per journey:
 *   - browser: API calls, RSC requests (prefetch + navigation), document loads
 *   - server (local only, NLZ_PERF_COUNTERS=1 on `next start`): dynamic renders, ISR HIT /
 *     STALE / MISS, API requests (and how many were CDN-cacheable), DB queries
 *
 * Usage:
 *   NLZ_PERF_COUNTERS=1 VERCEL_ENV=preview DATABASE_URL=... next start -p 3400   (server)
 *   E2E_BASE_URL=http://127.0.0.1:3400 node tests/perf-anon-journey.mjs
 *
 * Against a deployed Preview (no server counters), it reports the x-vercel-cache mix instead:
 *   E2E_BASE_URL=https://<preview>.vercel.app node tests/perf-anon-journey.mjs
 * Env: JOURNEYS (50), PERF_CITY (bengaluru), PERF_JSON (write the summary JSON here),
 *      PERF_WARMUP (1 = one unmeasured journey first, default 1).
 */
import { writeFileSync } from "node:fs";
import { chromium } from "playwright";

const BASE = (process.env.E2E_BASE_URL || "http://127.0.0.1:3400").replace(/\/$/, "");
const JOURNEYS = Number(process.env.JOURNEYS || 50);
const CITY = process.env.PERF_CITY || "bengaluru";
const WARMUP = process.env.PERF_WARMUP !== "0";
if (/^https?:\/\/(www\.)?nightlifez\.com/.test(BASE)) throw new Error("perf-anon-journey must not run against production");

async function serverCounters(reset = false) {
  try {
    const r = await fetch(`${BASE}/__nlz_perf${reset ? "?reset=1" : ""}`, { cache: "no-store" });
    if (!r.ok || !(r.headers.get("content-type") || "").includes("json")) return null;
    return await r.json();
  } catch {
    return null;
  }
}

async function exists(path) {
  const r = await fetch(`${BASE}${path}`, { redirect: "manual" });
  return r.status === 200;
}

function isRsc(req) {
  const h = req.headers();
  return h["rsc"] === "1" || req.url().includes("_rsc=");
}

async function journey(browser, paths) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  const seen = { api: [], rsc: [], docs: [], vercelCache: {} };
  page.on("request", (req) => {
    const u = new URL(req.url());
    if (u.origin !== new URL(BASE).origin) return;
    if (u.pathname.startsWith("/api/")) seen.api.push(`${req.method()} ${u.pathname}`);
    else if (isRsc(req)) seen.rsc.push(`${req.headers()["next-router-prefetch"] ? "prefetch" : "nav"} ${u.pathname}`);
    else if (req.resourceType() === "document") seen.docs.push(u.pathname + u.search);
  });
  page.on("response", (res) => {
    const u = new URL(res.url());
    if (u.origin !== new URL(BASE).origin) return;
    const isPageOrApi = u.pathname.startsWith("/api/") || res.request().resourceType() === "document" || isRsc(res.request());
    if (!isPageOrApi) return;
    const v = res.headers()["x-vercel-cache"];
    if (v) seen.vercelCache[v] = (seen.vercelCache[v] || 0) + 1;
  });

  const settle = () => page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});
  const eventHrefs = () =>
    page.$$eval('main a[href^="/events/"]', (as) =>
      [...new Set(as.map((a) => a.getAttribute("href")).filter((h) => h && /^\/events\/[^/?]+$/.test(h)))]
    );
  await page.goto(`${BASE}/`, { waitUntil: "load" });
  await settle();
  const homeHrefs = await eventHrefs();
  await page.goto(`${BASE}${paths.city}`, { waitUntil: "load" });
  await settle();
  await page.goto(`${BASE}${paths.events}`, { waitUntil: "load" });
  await settle();
  // A page of cards: scroll to the bottom in steps so each card enters the viewport.
  for (let i = 0; i < 6; i++) {
    await page.mouse.wheel(0, 700);
    await page.waitForTimeout(120);
  }
  await settle();
  // Three event pages: the list's own cards are clicked (client navigation); the seed has one
  // event per city, so the rest are other events from the home page, opened by URL.
  const hrefs = (await eventHrefs()).slice(0, 3);
  const extra = homeHrefs.filter((h) => !hrefs.includes(h)).slice(0, 3 - hrefs.length);
  for (const href of hrefs) {
    const link = page.locator(`main a[href="${href}"]`).first();
    await link.scrollIntoViewIfNeeded().catch(() => {});
    await Promise.all([page.waitForURL(`**${href}`, { timeout: 15000 }).catch(() => {}), link.click()]);
    await settle();
    await page.goBack({ waitUntil: "load" }).catch(() => {});
    await settle();
  }
  for (const href of extra) {
    await page.goto(`${BASE}${href}`, { waitUntil: "load" });
    await settle();
  }
  await ctx.close();
  return { ...seen, eventPages: hrefs.length + extra.length };
}

const browser = await chromium.launch();
const paths = {
  city: (await exists(`/c/${CITY}`)) ? `/c/${CITY}` : `/?city=${CITY}`,
  events: (await exists(`/c/${CITY}/events`)) ? `/c/${CITY}/events` : `/events?city=${CITY}`
};
console.log(`base ${BASE}  city ${paths.city}  events ${paths.events}  journeys ${JOURNEYS}`);
if (WARMUP) await journey(browser, paths); // first visit after a deploy fills the caches

const rows = [];
for (let i = 0; i < JOURNEYS; i++) {
  await serverCounters(true);
  const b = await journey(browser, paths);
  const s = await serverCounters(false);
  rows.push({ browser: b, server: s });
  if (i === 0) {
    console.log("journey 1 detail:", JSON.stringify({ api: b.api, rsc: b.rsc, server: s?.byPath }, null, 1));
  }
}
await browser.close();

const avg = (f) => rows.reduce((a, r) => a + (f(r) ?? 0), 0) / rows.length;
const vc = {};
for (const r of rows) for (const [k, v] of Object.entries(r.browser.vercelCache)) vc[k] = (vc[k] || 0) + v;
const vcTotal = Object.values(vc).reduce((a, b) => a + b, 0);
const summary = {
  base: BASE,
  paths,
  journeys: rows.length,
  perJourney: {
    eventPagesOpened: avg((r) => r.browser.eventPages),
    browserApiCalls: avg((r) => r.browser.api.length),
    browserRscRequests: avg((r) => r.browser.rsc.length),
    browserRscPrefetches: avg((r) => r.browser.rsc.filter((x) => x.startsWith("prefetch")).length),
    browserDocumentLoads: avg((r) => r.browser.docs.length),
    serverDynamicRenders: rows[0].server ? avg((r) => r.server.dynamicRenders) : null,
    serverIsrHits: rows[0].server ? avg((r) => r.server.cacheHits) : null,
    serverIsrStale: rows[0].server ? avg((r) => r.server.cacheStale) : null,
    serverIsrMisses: rows[0].server ? avg((r) => r.server.cacheMisses) : null,
    serverApiRequests: rows[0].server ? avg((r) => r.server.apiRequests) : null,
    serverApiCdnCacheable: rows[0].server ? avg((r) => r.server.apiCdnCacheable) : null,
    serverDbQueries: rows[0].server ? avg((r) => r.server.dbQueries) : null
  },
  apiCallsSeen: [...new Set(rows.flatMap((r) => r.browser.api))],
  vercelCache: vcTotal ? { ...vc, hitRatio: ((vc.HIT || 0) + (vc.STALE || 0) + (vc.PRERENDER || 0)) / vcTotal } : null
};
console.log(JSON.stringify(summary, null, 2));
if (process.env.PERF_JSON) writeFileSync(process.env.PERF_JSON, JSON.stringify({ summary, rows }, null, 2));
