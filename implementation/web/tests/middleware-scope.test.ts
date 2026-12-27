/**
 * Fix 7 (perf/zero-cost-browsing): middleware runs only where it has work to do. Every run is a
 * billed invocation ahead of the CDN cache, so anonymous browsing of cached pages must not hit it.
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { middlewareMatcher } from "./helpers/middlewareMatcher.ts";

const WEB = fileURLToPath(new URL("..", import.meta.url));
const EVT = "solstice-soundwave-bengaluru-2026";

for (const fromBuild of [false, true]) {
  test(`matcher (${fromBuild ? "build manifest" : "source config"})`, (t) => {
    const runs = middlewareMatcher(WEB);
    if (fromBuild && !runs.fromBuild) return t.skip("no current build");
    if (!fromBuild && runs.fromBuild) {
      // force the source simulation too
      fs.renameSync(`${WEB}/.next/server/middleware-manifest.json`, `${WEB}/.next/server/middleware-manifest.json.bak`);
      try {
        return check(middlewareMatcher(WEB));
      } finally {
        fs.renameSync(`${WEB}/.next/server/middleware-manifest.json.bak`, `${WEB}/.next/server/middleware-manifest.json`);
      }
    }
    check(runs);
  });
}

function check(runs: (p: string, host?: string) => boolean) {
  const consumer = ["nightlifez.com", "www.nightlifez.com", "nightlifez-git-x.vercel.app", "localhost:3000"];
  // never on the consumer host: static files, images, cached catalogue pages, cron, cached APIs
  for (const host of consumer) {
    for (const p of [
      "/_next/static/chunks/x.js",
      "/_next/image",
      "/art/evt.svg",
      "/brand/logo.svg",
      "/icons/i.png",
      "/favicon.ico",
      "/sw.js",
      "/manifest.webmanifest",
      "/robots.txt",
      "/sitemap.xml",
      "/c/goa",
      "/c/goa/events",
      "/c/goa/events/comedy",
      `/events/${EVT}`,
      "/venues/x",
      "/artists/y",
      "/o/z",
      "/policies/terms-of-service",
      "/privacy",
      "/api/events",
      `/api/events/${EVT}`,
      "/api/locations",
      "/api/cron/expire-holds"
    ]) {
      assert.equal(runs(p, host), false, `${host}${p} must not run middleware`);
    }
    // where it has work: city rewrite, redirects, personal/transactional pages, API writes
    for (const p of [
      "/",
      "/events",
      `/events/${EVT}/book`,
      "/checkout/ticket/b1",
      "/bookings",
      "/bookings/approve/t",
      "/account",
      "/exclusive-access",
      "/exclusive-access/join/p1",
      "/trips",
      "/memberships",
      "/admin",
      "/admin/users",
      "/organiser",
      "/organiser/guest-list/e1",
      "/promoter",
      "/promoter/apply",
      // R2.5 creator portal and creator links (/r/<handle>, /r/<handle>/<event>)
      "/creator",
      "/r/meera",
      "/r/meera/some-event",
      "/api/creator/portal",
      "/venue-portal",
      "/staff",
      "/api/auth/me",
      "/api/auth/otp/request",
      "/api/checkout/quote",
      "/api/holds",
      "/api/bookings/b1/upi-claim",
      `/api/events/${EVT}/payment-options`,
      `/api/events/${EVT}/questions`,
      "/api/tracking/touchpoint",
      "/api/organiser/events",
      "/api/webhooks/payments",
      "/api/events/x/y"
    ]) {
      assert.equal(runs(p, host), true, `${host}${p} must run middleware`);
    }
  }
  // admin / partner / demo hosts: every path except static files and cron
  for (const host of ["admin.nightlifez.com", "partner.nightlifez.com", "demo.nightlifez.com", "admin.localhost:3100", "partner.localhost:3100"]) {
    for (const p of ["/", "/login", "/venue", "/c/goa", `/events/${EVT}`, "/venues/x", "/api/events", "/api/locations", "/organiser"]) {
      assert.equal(runs(p, host), true, `${host}${p} must run middleware`);
    }
    for (const p of ["/_next/static/x.js", "/art/x.svg", "/favicon.ico", "/api/cron/expire-holds"]) {
      assert.equal(runs(p, host), false, `${host}${p} must not run middleware`);
    }
  }
}

test("middleware stays edge-safe: no database, no fetch, no node: imports", () => {
  const mw = fs.readFileSync(`${WEB}/src/middleware.ts`, "utf8");
  assert.doesNotMatch(mw, /from "node:|getPool|repository|authStore|\bfetch\(/);
  assert.doesNotMatch(mw, /export const runtime = "nodejs"/);
  // the cross-origin mutation check still guards every API write it sees
  assert.match(mw, /pathname\.startsWith\("\/api\/"\) &&\s*!pathname\.startsWith\("\/api\/webhooks\/"\) &&\s*\["POST", "PUT", "PATCH", "DELETE"\]/);
});

test("the visitor counter is reachable on the organiser and admin addresses", () => {
  const src = fs.readFileSync(`${WEB}/src/middleware.ts`, "utf8");
  for (const name of ["PARTNER_ALLOWED_PREFIXES", "ADMIN_ALLOWED_PREFIXES"]) {
    const list = new RegExp(`const ${name} = \\[([\\s\\S]*?)\\];`).exec(src)?.[1] ?? "";
    assert.ok(list.includes('"/api/hit"'), `${name} must allow /api/hit, or visits from organiser ads are not counted`);
  }
});
