import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const readSrc = (rel: string) => fs.readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");

test("FollowHostButton uses real /api/organisations/[orgId]/follow + inline OTP gate", () => {
  const comp = readSrc("src/components/FollowHostButton.tsx");
  const route = readSrc("src/app/api/organisations/[orgId]/follow/route.ts");
  assert.match(comp, /\/api\/organisations\/\$\{encodeURIComponent\(organizationId\)\}\/follow/);
  assert.match(comp, /InlinePhoneOtpGate/);
  assert.match(comp, /hasSignedInHint\(\)/);
  assert.match(comp, /sendFollow\(true\)/);
  assert.match(route, /CREATE TABLE IF NOT EXISTS org_follows/);
  assert.match(route, /status: 401/);
});

test("SafetyReportButton reuses real POST /api/support with event context & inline OTP", () => {
  const comp = readSrc("src/components/SafetyReportButton.tsx");
  assert.match(comp, /fetch\("\/api\/support"/);
  assert.match(comp, /InlinePhoneOtpGate/);
  assert.match(comp, /data-testid="safety-report-confirmed"/);
  assert.match(comp, /112/);
});

test("NotificationBell preserves PR #29 zero-cost browsing invariant", () => {
  const comp = readSrc("src/components/NotificationBell.tsx");
  assert.match(comp, /if \(!hasSignedInHint\(\)\) return;\s*fetch\("\/api\/notifications"/);
  assert.equal(comp.includes("/api/auth/me"), false);
});

test("Event detail page hides exact address for INVITE_ONLY events & includes Share/Follow/Safety", () => {
  const page = readSrc("src/app/events/[slug]/page.tsx");
  assert.match(page, /event\.visibility === "INVITE_ONLY"/);
  assert.match(page, /data-testid="masked-venue-notice"/);
  assert.match(page, /<ShareInviteButton/);
  assert.match(page, /<FollowHostButton/);
  assert.match(page, /<SafetyReportButton/);
});

test("Live marketplace features (/mates, MARKET, <Nearest />) remain preserved after PR #43 merge", () => {
  const listing = readSrc("src/components/events/EventsListing.tsx");
  const browser = readSrc("src/components/events/EventsBrowser.tsx");
  const header = readSrc("src/components/AppHeader.tsx");
  assert.match(listing, /MARKET/);
  assert.match(listing, /<Nearest\b/);
  assert.match(listing, /extractLocalityFromAddress/);
  assert.match(browser, /data-testid="locality-filters"/);
  assert.match(browser, /data-testid="interest-boost-pill"/);
  assert.match(browser, /<Panel\b/);
  assert.match(header, /href: "\/mates"/);
  assert.match(header, /<NotificationBell\b/);
});
