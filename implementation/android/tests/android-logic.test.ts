import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  ALL_ROLES,
  calculatePriceBreakdown,
  normalizePhoneNumber,
  otpRequestSchema,
  otpVerifySchema,
  SEED_EVENTS,
  SYNTHETIC_QA_IDENTITIES
} from "../../shared/src/index.ts";
import { resolveAndroidEnvironmentConfig } from "../src/lib/config.ts";
import { resolveAndroidRoleEntryPoints } from "../src/lib/roles.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

test("Android Expo app configuration defines single package id com.jakuraa.nightlifez and EAS profiles", () => {
  const appJson = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../app.json"), "utf8"));
  const easJson = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../eas.json"), "utf8"));
  const pkgJson = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../package.json"), "utf8"));

  assert.equal(appJson.expo.android.package, "com.jakuraa.nightlifez");
  assert.equal(appJson.expo.scheme, "nightlifez");
  assert.equal(appJson.expo.android.edgeToEdgeEnabled, undefined);
  assert.ok(pkgJson.dependencies["expo-constants"]);
  assert.ok(pkgJson.dependencies["expo-linking"]);
  assert.ok(pkgJson.dependencies["expo-camera"]);
  assert.equal(easJson.build.preview.android.buildType, "apk");
  assert.equal(easJson.build.production.android.buildType, "app-bundle");
});

test("CR-04 regression: Android release config fails closed without valid HTTPS production URL and strips preview/QA tools", () => {
  const sessionSrc = fs.readFileSync(path.resolve(__dirname, "../src/lib/session.tsx"), "utf8");
  const accountSrc = fs.readFileSync(path.resolve(__dirname, "../app/account.tsx"), "utf8");
  assert.equal(sessionSrc.includes("nightlifez-git-feature"), false, "Must never hardcode Vercel preview branch URL");
  assert.ok(accountSrc.includes("qaToolsEnabled"), "Account screen must gate QA tools behind qaToolsEnabled");

  const missingProd = resolveAndroidEnvironmentConfig({ isDev: false });
  assert.equal(missingProd.apiBaseUrl, "");
  assert.equal(missingProd.qaToolsEnabled, false);
  assert.ok(missingProd.configError);

  const previewProd = resolveAndroidEnvironmentConfig({
    isDev: false,
    expoPublicApiUrl: "https://nightlifez-git-feat-jakuraa.vercel.app"
  });
  assert.equal(previewProd.apiBaseUrl, "");
  assert.ok(previewProd.configError);

  const httpProd = resolveAndroidEnvironmentConfig({
    isDev: false,
    expoPublicApiUrl: "http://nightlifez.com"
  });
  assert.equal(httpProd.apiBaseUrl, "");
  assert.ok(httpProd.configError);

  const validProd = resolveAndroidEnvironmentConfig({
    isDev: false,
    expoPublicApiUrl: "https://nightlifez.com/"
  });
  assert.equal(validProd.apiBaseUrl, "https://nightlifez.com");
  assert.equal(validProd.qaToolsEnabled, false);
  assert.equal(validProd.configError, null);
});

test("CR-03 regression: Android booking flow has no fabricated offline confirmed booking or hold fallbacks", () => {
  const bookSrc = fs.readFileSync(path.resolve(__dirname, "../app/events/[slug]/book.tsx"), "utf8");
  const sessionSrc = fs.readFileSync(path.resolve(__dirname, "../src/lib/session.tsx"), "utf8");
  const indexSrc = fs.readFileSync(path.resolve(__dirname, "../app/(tabs)/index.tsx"), "utf8");

  assert.equal(bookSrc.includes("NLZ-OFFLINE-"), false);
  assert.equal(bookSrc.includes("Offline local hold active"), false);
  assert.equal(bookSrc.includes("SEED_EVENTS"), false);
  assert.equal(indexSrc.includes("SEED_EVENTS"), false);
  assert.equal(sessionSrc.includes("cancelLocalOrRemoteBooking"), false);
});

test("Android role-aware entry points cover all 8 required roles and keep Super Admin web-only", () => {
  const requiredRoles = [
    "attendee",
    "organiser_owner",
    "organiser_admin",
    "event_manager",
    "promoter_partner",
    "venue_manager",
    "box_office",
    "checkin_staff"
  ] as const;

  for (const role of requiredRoles) {
    const res = resolveAndroidRoleEntryPoints(
      [
        {
          id: `ra_${role}`,
          userId: "u1",
          role,
          organizationId: role.startsWith("organiser") || role === "event_manager" || role === "promoter_partner" ? "org-1" : null,
          venueSlug: role === "venue_manager" ? "venue-1" : null,
          eventId: role === "box_office" || role === "checkin_staff" || role === "event_manager" ? "evt-1" : null,
          grantedBy: "usr-super-admin",
          createdAt: "2026-12-01T00:00:00Z"
        }
      ],
      [role]
    );
    assert.equal(res.hasWebOnlyPlatformRole, false);
    if (role === "attendee") {
      assert.equal(res.entries.length, 2);
    } else if (role === "box_office" || role === "checkin_staff") {
      assert.ok(res.entries.some((e) => e.route === "/staff"), `Expected /staff entry for ${role}`);
    } else {
      assert.ok(res.entries.some((e) => e.route === "/partner"), `Expected /partner entry for ${role}`);
    }
  }

  const superAdminRouting = resolveAndroidRoleEntryPoints(
    [
      {
        id: "ra_sa",
        userId: "u_sa",
        role: "platform_super_admin",
        organizationId: null,
        venueSlug: null,
        eventId: null,
        grantedBy: null,
        createdAt: "2026-12-01T00:00:00Z"
      }
    ],
    ["platform_super_admin"]
  );
  assert.equal(superAdminRouting.hasWebOnlyPlatformRole, true);
  assert.ok(!superAdminRouting.entries.some((e) => (e.route as string) === "/admin"));
});

test("Android booking screen shares deterministic pricing rules from @nightlifez/shared", () => {
  const event = SEED_EVENTS[3];
  const breakdown = calculatePriceBreakdown({
    tiers: event.tiers,
    selections: [{ tierId: "tier-tide-ga", quantity: 2 }],
    offers: event.offers,
    offerCode: "GOASUN500",
    now: new Date("2026-11-26T00:00:00Z")
  });
  assert.equal(breakdown.subtotalInr, 7998);
  assert.equal(breakdown.discountInr, 500);
  assert.equal(breakdown.appliedOfferCode, "GOASUN500");
});

test("Android phone-first OTP schemas, normalization, and QA role parity match backend", () => {
  assert.equal(normalizePhoneNumber("98765 00001", "+91"), "+919876500001");
  assert.equal(otpRequestSchema.parse({ phone: "9876500001" }).countryCode, "+91");
  assert.throws(() => otpVerifySchema.parse({ challengeId: "otp_123456", code: "123" }));

  const qaRoles = new Set(SYNTHETIC_QA_IDENTITIES.flatMap((q) => q.roles.map((r) => r.role)));
  for (const role of ALL_ROLES) {
    assert.ok(qaRoles.has(role), `Missing Android QA identity for role: ${role}`);
  }
});

test("Android consumer bottom tabs match web MobileBottomNav (For You, Events, Trips, Exclusive)", () => {
  const layoutSrc = fs.readFileSync(path.resolve(__dirname, "../app/(tabs)/_layout.tsx"), "utf8");
  const tripsSrc = fs.readFileSync(path.resolve(__dirname, "../app/(tabs)/trips.tsx"), "utf8");
  const exclusiveSrc = fs.readFileSync(path.resolve(__dirname, "../app/(tabs)/exclusive.tsx"), "utf8");

  assert.match(layoutSrc, /name="index"\s+options=\{\{\s*title:\s*"For You"\s*\}\}/);
  assert.match(layoutSrc, /name="events"\s+options=\{\{\s*title:\s*"Events"\s*\}\}/);
  assert.match(layoutSrc, /name="trips"\s+options=\{\{\s*title:\s*"Trips"\s*\}\}/);
  assert.match(layoutSrc, /name="exclusive"\s+options=\{\{\s*title:\s*"Exclusive"\s*\}\}/);

  // Legacy vertical tabs must remain hidden from the visible tab bar.
  for (const legacy of ["dining", "movies", "play"]) {
    assert.match(layoutSrc, new RegExp(`name="${legacy}"\\s+options=\\{\\{\\s*href:\\s*null\\s*\\}\\}`));
  }

  // New tabs must use live API URLs and never fabricate offline seed data.
  assert.ok(tripsSrc.includes("/api/trips"));
  assert.ok(exclusiveSrc.includes("/api/exclusive-access"));
  assert.equal(tripsSrc.includes("SEED_"), false);
  assert.equal(exclusiveSrc.includes("SEED_"), false);
});
