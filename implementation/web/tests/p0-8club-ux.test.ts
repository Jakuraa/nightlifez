import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { SEED_EVENTS } from "@nightlifez/shared";
import {
  applyEventListFilters,
  extractLocalityFromAddress,
  parseEventListFilters,
  rankEventsByInterests,
  slugifyLocality
} from "../src/lib/eventFilters.ts";

const readSrc = (rel: string) => fs.readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");

test("P0 SaveItemButton opens InlinePhoneOtpGate when anonymous and handles 401 expiry", () => {
  const src = readSrc("src/components/SaveItemButton.tsx");
  assert.match(src, /if \(!hasSignedInHint\(\)\) return;\s*fetch\("\/api\/saved"\)/);
  assert.match(src, /InlinePhoneOtpGate/);
  assert.match(src, /role="dialog"/);
  assert.match(src, /res\.status === 401/);
  assert.match(src, /resetClientSession\(\)/);
  assert.match(src, /data-testid="save-item-btn"/);
  assert.match(src, /data-testid="save-otp-modal"/);
  // Must not redirect users to /account via raw error copy.
  assert.equal(src.includes("Sign in on Account page to save"), false);
});

test("P0 extractLocalityFromAddress parses Indian venue addresses cleanly", () => {
  assert.equal(
    extractLocalityFromAddress("North Aerospace Corridor, Yelahanka, Bengaluru, Karnataka 560064", "Bengaluru"),
    "Yelahanka"
  );
  assert.equal(
    extractLocalityFromAddress("Dockyard Promenade, Sewri East, Mumbai, Maharashtra 400015", "Mumbai"),
    "Sewri East"
  );
  assert.equal(
    extractLocalityFromAddress("Chapora Cliff Road, Vagator, North Goa 403509", "Goa"),
    "Vagator"
  );
  assert.equal(
    extractLocalityFromAddress("Financial District Boulevard, Gachibowli, Hyderabad, Telangana 500032", "Hyderabad"),
    "Gachibowli"
  );
  assert.equal(extractLocalityFromAddress("SingleSegmentAddress"), null);
  assert.equal(extractLocalityFromAddress(""), null);
  assert.equal(slugifyLocality("Sewri East"), "sewri-east");
});

test("P0 locality quick filter filters events cleanly without server calls", () => {
  const sample = SEED_EVENTS.slice(0, 3);
  const eventLocalities: Record<string, string> = {
    [sample[0].id]: "Yelahanka",
    [sample[1].id]: "Sewri East",
    [sample[2].id]: "Peelamedu"
  };

  const parsed = parseEventListFilters(new URLSearchParams("locality=sewri-east"));
  assert.equal(parsed.locality, "sewri-east");

  const filtered = applyEventListFilters(sample, parsed, { eventLocalities });
  assert.deepEqual(filtered.map((e) => e.id), [sample[1].id]);

  // Omitting locality returns all events unchanged.
  const all = applyEventListFilters(sample, parseEventListFilters(new URLSearchParams("")), { eventLocalities });
  assert.equal(all.length, 3);
});

test("P0 rankEventsByInterests applies conservative, stable ordering without hiding events", () => {
  const base = SEED_EVENTS.slice(0, 4).map((e, i) => ({
    ...e,
    id: `evt-${i}`,
    isFeatured: i === 0 || i === 1,
    category: (["concerts", "comedy", "parties", "comedy"] as const)[i]
  }));

  // Empty preferences preserve order untouched.
  assert.deepEqual(
    rankEventsByInterests(base, []).map((e) => e.id),
    ["evt-0", "evt-1", "evt-2", "evt-3"]
  );

  // Featured stays ahead of non-featured; comedy floats within each group.
  const ranked = rankEventsByInterests(base, ["comedy"]);
  assert.deepEqual(
    ranked.map((e) => e.id),
    ["evt-1", "evt-0", "evt-3", "evt-2"]
  );
  assert.equal(ranked.length, base.length);
});

test("P0 interest ranking never triggers session fetch for anonymous browsing", () => {
  const homeStrip = readSrc("src/components/home/PersonalizedForYouStrip.tsx");
  const browser = readSrc("src/components/events/EventsBrowser.tsx");
  const account = readSrc("src/app/account/page.tsx");

  assert.match(homeStrip, /getClientSession\(\)/);
  assert.equal(homeStrip.includes("/api/auth/me"), false);
  assert.match(browser, /getClientSession\(\)/);
  assert.equal(browser.includes("/api/auth/me"), false);
  assert.match(account, /data-testid="onboarding-interests"/);
  assert.match(account, /data-testid="skip-onboarding-btn"/);
  assert.match(account, /useState<string\[\]>\(\[\]\)/);
});
