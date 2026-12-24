/**
 * Fix 6 + hard constraint (perf/zero-cost-browsing): only the public catalogue GET APIs are CDN
 * cached; nothing that reads a session or returns personal data ever sends a shared-cache header;
 * checkout, booking, stock/holds, payment status, "I've paid", organiser verification,
 * bookings/wallet and the portals stay dynamic or no-store.
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const WEB = fileURLToPath(new URL("..", import.meta.url));
const read = (rel: string) => fs.readFileSync(path.join(WEB, rel), "utf8");
const code = (rel: string) => read(rel).replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");

function files(dir: string, name: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const e of fs.readdirSync(path.join(WEB, d), { withFileTypes: true })) {
      const rel = path.join(d, e.name);
      if (e.isDirectory()) walk(rel);
      else if (e.name === name) out.push(rel);
    }
  };
  walk(dir);
  return out.sort();
}

/** API routes (path under /api) that may be cached by the CDN: public catalogue, no session. */
const CDN_CACHED_APIS = ["events", "events/[slug]", "locations"];
/** Public event photos under unguessable, never-changing names. ID photos have their own guarded, never-cached route. */
const PUBLIC_FILE_APIS = ["media/[id]"];

/** A response header or segment config that lets a shared cache keep the response. */
const SHARED_CACHE =
  /PUBLIC_CDN_CACHE_CONTROL|s-maxage|\bmax-age=[1-9]|Cache-Control["']?\s*[:,]\s*["'`]public|force-static|export const revalidate = [1-9]|unstable_cache/;

/** Reads the caller's identity: cookies, session, auth assertions. */
const READS_SESSION =
  /getSessionFromRequest|getSessionByToken|extractSessionTokenFromRequest|assertAuthorized|\bcookies\(\)|request\.cookies|headers\.get\(\s*["']cookie["']\s*\)|readCookie\(|getSessionCookieName|require[A-Z]\w*(Session|Access|Role|User|Organi[sz]er|Admin|Staff)\w*\(/;

const apiRoute = (f: string) => path.dirname(f).replace(/^src\/app\/api\/?/, "");

test("public catalogue APIs: public, s-maxage=60, stale-while-revalidate=300 and no session read", () => {
  assert.match(code("src/lib/publicCatalog.ts"), /export const PUBLIC_CDN_CACHE_CONTROL = "public, s-maxage=60, stale-while-revalidate=300";/);
  for (const r of CDN_CACHED_APIS) {
    const c = code(`src/app/api/${r}/route.ts`);
    assert.match(c, /"Cache-Control": PUBLIC_CDN_CACHE_CONTROL/, `/api/${r} sets the CDN header`);
    assert.doesNotMatch(c, READS_SESSION, `/api/${r} must not read a session`);
    assert.doesNotMatch(c, /headers\.get\(/, `/api/${r} must not vary on request headers`);
  }
  // Public fields only: the detail API is the same public (published-only) read as the event page.
  assert.match(code("src/app/api/events/[slug]/route.ts"), /getPublicEventDetail\(slug\)/);
});

test("no API route that reads a session/cookie sets a shared-cache header", () => {
  const routes = files("src/app/api", "route.ts");
  assert.ok(routes.length > 80);
  const offenders = routes.filter((f) => {
    const c = code(f);
    return READS_SESSION.test(c) && SHARED_CACHE.test(c);
  });
  assert.deepEqual(offenders, []);
});

test("only the allow-listed public catalogue APIs can be cached at all", () => {
  const offenders = files("src/app/api", "route.ts")
    .filter((f) => ![...CDN_CACHED_APIS, ...PUBLIC_FILE_APIS].includes(apiRoute(f)))
    .filter((f) => SHARED_CACHE.test(code(f)));
  assert.deepEqual(offenders, []);
});

/** The never-cached list (API). Each must stay dynamic and never send a shared-cache header. */
export const NEVER_CACHED_APIS = [
  "checkout/[kind]/[id]", // checkout state, payment status
  "checkout/[kind]/[id]/paid", // "I've paid"
  "checkout/quote", // live price + stock
  "holds", // stock holds
  "bookings", // bookings
  "bookings/[id]/upi-claim", // "I've paid" (UPI claim)
  "bookings/[id]/cancel",
  "bookings/wallet-recover", // wallet
  "bookings/wallet-session", // wallet
  "bookings/approve/[token]",
  "payments/orders",
  "events/[slug]/payment-options", // UPI guards
  "webhooks/payments",
  "organiser/payments/[bookingId]/verify", // organiser verification
  "organiser/payment-inbox",
  "organiser/payment-inbox/decision",
  "organiser/approvals/[bookingId]/decide",
  "exclusive-access",
  "memberships",
  "saved",
  "auth/me",
  "promoter/portal",
  "venue-portal",
  "staff/scan",
  "admin/overview",
  "tracking/touchpoint"
];

test("never-cached APIs: dynamic, no shared-cache header, no static/revalidate config", () => {
  for (const r of NEVER_CACHED_APIS) {
    const f = `src/app/api/${r}/route.ts`;
    assert.ok(fs.existsSync(path.join(WEB, f)), `${f} exists`);
    const c = code(f);
    assert.doesNotMatch(c, SHARED_CACHE, `${f} must not be cacheable`);
    assert.doesNotMatch(c, /export const dynamic = ["']force-static["']|export const revalidate\b/, f);
  }
  // Portals: every organiser/admin/staff/promoter/creator API.
  for (const f of files("src/app/api", "route.ts").filter((x) => /^src\/app\/api\/(organiser|admin|staff|promoter|creator|partner|venue-portal)\//.test(x))) {
    assert.doesNotMatch(code(f), SHARED_CACHE, f);
  }
});

/** The never-cached list (pages). Server pages are force-dynamic; the rest are client shells
 *  that render no server data (their data comes from the no-store APIs above). */
export const NEVER_CACHED_PAGES: Record<string, "dynamic" | "client-shell"> = {
  "checkout/[kind]/[id]": "dynamic",
  "events/[slug]/book": "dynamic",
  "exclusive-access/join/[planId]": "dynamic",
  "lab/upi-launch": "dynamic",
  "search": "dynamic",
  bookings: "client-shell",
  "bookings/approve/[token]": "client-shell",
  account: "client-shell",
  "exclusive-access": "client-shell",
  "exclusive-access/wallet": "client-shell",
  organiser: "client-shell",
  "organiser/guest-list/[eventId]": "client-shell",
  admin: "client-shell",
  promoter: "client-shell",
  "promoter/apply": "client-shell",
  staff: "client-shell",
  "venue-portal": "client-shell",
  trips: "client-shell"
};

test("never-cached pages stay dynamic, or are client shells with no server data", () => {
  for (const [p, kind] of Object.entries(NEVER_CACHED_PAGES)) {
    const f = `src/app/${p}/page.tsx`;
    const raw = read(f);
    const c = code(f);
    // (Public catalogue reads for the header's city list are fine; the page itself is not cached.)
    assert.doesNotMatch(c, /export const revalidate = [1-9]|force-static|generateStaticParams|unstable_cache/, `${f} must not be cached`);
    if (kind === "dynamic") {
      assert.match(c, /export const dynamic = "force-dynamic";/, `${f} is force-dynamic`);
    } else {
      assert.match(raw, /^["']use client["'];/, `${f} is a client shell`);
    }
  }
  // Stock correctness: /book re-reads the event live (not the cached catalogue).
  const book = code("src/app/events/[slug]/book/page.tsx");
  assert.match(book, /getEventDetail\(slug\)/);
  assert.doesNotMatch(book, /getPublicEventDetail/, "the event (price, tiers, stock) is never the cached copy");
  // /bookings is also no-store at the edge (next.config headers()).
  assert.match(read("next.config.ts"), /source: "\/bookings",[\s\S]*?"Cache-Control", value: "no-store"/);
});

test("build output (when present): no never-cached route is prerendered with data", () => {
  const manifest = path.join(WEB, ".next/prerender-manifest.json");
  if (!fs.existsSync(manifest)) return; // unit run without a build
  const m = JSON.parse(fs.readFileSync(manifest, "utf8")) as { routes: Record<string, unknown>; dynamicRoutes: Record<string, unknown> };
  const prerendered = new Set([...Object.keys(m.routes), ...Object.keys(m.dynamicRoutes)]);
  for (const [p, kind] of Object.entries(NEVER_CACHED_PAGES)) {
    if (kind === "dynamic") assert.equal(prerendered.has(`/${p}`), false, `/${p} must not be prerendered`);
  }
  for (const r of NEVER_CACHED_APIS) assert.equal(prerendered.has(`/api/${r}`), false, `/api/${r} must not be prerendered`);
});
