/**
 * Fix 8 (perf/zero-cost-browsing): crawlers stay on the cached catalogue, and every
 * unauthenticated write endpoint is rate limited with the shared limiter (checkSharedRateLimit,
 * src/lib/rateLimit.ts: Postgres-backed, memory fallback locally).
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { middlewareMatcher } from "./helpers/middlewareMatcher.ts";

const WEB = fileURLToPath(new URL("..", import.meta.url));
const read = (rel: string) => fs.readFileSync(`${WEB}/${rel}`, "utf8");
const code = (rel: string) => read(rel).replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");

test("public/robots.txt keeps crawlers out of APIs, transactions, personal pages and portals", () => {
  const robots = read("public/robots.txt");
  const disallowed = [...robots.matchAll(/^Disallow: (\S+)$/gm)].map((m) => m[1]);
  for (const p of ["/api/", "/checkout/", "/bookings", "/search", "/lab/", "/creator", "/organiser", "/admin"]) {
    assert.ok(disallowed.includes(p), `Disallow: ${p}`);
  }
  assert.match(robots, /^User-agent: \*$/m);
  assert.match(robots, /^Allow: \/$/m);
  assert.match(robots, /^Sitemap: https:\/\/nightlifez\.com\/sitemap\.xml$/m);
  // the catalogue stays crawlable
  for (const p of ["/c/", "/events/", "/venues/", "/artists/", "/o/"]) assert.ok(!disallowed.includes(p), p);
});

test("admin/partner/demo hosts answer robots.txt with Disallow: / ; consumer host gets the static file", () => {
  const mw = code("src/middleware.ts");
  assert.match(
    mw,
    /pathname === "\/robots\.txt" && \(surface === "admin" \|\| surface === "partner" \|\| surface === "demo"\)[\s\S]{0,80}"User-agent: \*\\nDisallow: \/\\n"/
  );
  const runs = middlewareMatcher(WEB);
  assert.equal(runs("/robots.txt", "admin.nightlifez.com"), true);
  assert.equal(runs("/robots.txt", "partner.nightlifez.com"), true);
  assert.equal(runs("/robots.txt", "nightlifez.com"), false, "consumer host: static file, no middleware");
});

test("unauthenticated write endpoints use the shared limiter", () => {
  // OTP request / resend: per IP and per phone (in the service)
  for (const f of ["src/app/api/auth/otp/request/route.ts", "src/app/api/auth/otp/resend/route.ts"]) {
    assert.match(code(f), /getTrustedClientIp\(request\)/, f);
  }
  const otp = code("src/lib/otpService.ts");
  assert.match(otp, /checkSharedRateLimit\(`otp_ip:\$\{clientIp\}`, 15, 10 \* 60_000\)/);
  assert.match(otp, /checkSharedRateLimit\(`otp_phone:\$\{phone\}`, 5, 10 \* 60_000\)/);
  assert.match(otp, /OTP_MAX_ATTEMPTS = 5/, "verify: bounded attempts per challenge");
  // "I've paid": UPI claim (may be anonymous) per booking and per caller across bookings
  const claim = code("src/app/api/bookings/[id]/upi-claim/route.ts");
  assert.match(claim, /checkSharedRateLimit\(`upi-claim:\$\{identityKey\}:\$\{id\}`, 10, 60_000\)/);
  assert.match(claim, /checkSharedRateLimit\(`upi-claim-any:\$\{identityKey\}`, 30, 10 \* 60_000\)/);
  assert.match(claim, /status: 429/);
  // "I've paid" on checkout (signed-in) per user + booking
  assert.match(code("src/app/api/checkout/[kind]/[id]/paid/route.ts"), /checkSharedRateLimit\(`checkout-paid:\$\{session\.user\.id\}:\$\{id\}`, 10, 60_000\)/);
  // tracking beacon per IP
  assert.match(code("src/app/api/tracking/touchpoint/route.ts"), /checkSharedRateLimit\(`touch:\$\{ip\}`, 60, 60_000\)/);
});
