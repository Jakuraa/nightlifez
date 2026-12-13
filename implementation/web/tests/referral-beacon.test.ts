/**
 * Fix 4 (perf/zero-cost-browsing): page-view tracking only for referred visitors, once per
 * session per event and link, via sendBeacon. Attribution data is unchanged.
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { planTouchpoint, readRefCodeCookie, REF_CODE_MAX_AGE_S, sendTouchpoint } from "../src/lib/referralBeacon.ts";

const code = (rel: string) =>
  fs.readFileSync(new URL(`../${rel}`, import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");

test("plain browsing sends nothing", () => {
  assert.equal(planTouchpoint("", "", "evt_1", "PAGE_VIEW"), null);
  assert.equal(planTouchpoint("?utm_source=ig&campaignId=c1", "nlz_preferred_city=goa", "evt_1", "PAGE_VIEW"), null, "utm without a code cannot be attributed");
  assert.equal(planTouchpoint("?ref=", "", "evt_1", "PAGE_VIEW"), null);
  assert.equal(planTouchpoint("?ref=A", "", "evt_1", "PAGE_VIEW"), null, "codes are >= 2 chars");
});

test("?ref= link: payload carries code, placement and utm (same fields as before)", () => {
  const plan = planTouchpoint("?ref=priya10&placementId=story&utm_source=ig&utm_campaign=nye", "", "evt_1", "PAGE_VIEW");
  assert.ok(plan);
  assert.equal(plan.urlCode, "priya10");
  assert.deepEqual(plan.payload, {
    code: "priya10",
    eventId: "evt_1",
    touchType: "PAGE_VIEW",
    placementId: "story",
    utmSource: "ig",
    utmCampaign: "nye"
  });
});

test("R2.5 creator campaign link: campaignId is sent and is part of the once-per-session key", () => {
  const withCampaign = planTouchpoint("?ref=priya10&campaignId=cmp_1", "", "evt_1", "PAGE_VIEW");
  const otherCampaign = planTouchpoint("?ref=priya10&campaignId=cmp_2", "", "evt_1", "PAGE_VIEW");
  const noCampaign = planTouchpoint("?ref=priya10", "", "evt_1", "PAGE_VIEW");
  assert.equal(withCampaign?.payload.campaignId, "cmp_1");
  assert.equal("campaignId" in (noCampaign?.payload ?? {}), false, "no campaignId key without one in the link");
  assert.notEqual(withCampaign?.guardKey, otherCampaign?.guardKey, "a different campaign is a new touch");
  assert.equal(REF_CODE_MAX_AGE_S, 60 * 60 * 24 * 30, "R2.5 attribution cookie lasts 30 days");
});

test("an earlier ref (cookie) still attributes, keyed once per session per event", () => {
  const a = planTouchpoint("", "x=1; nlz_ref_code=PRIYA10", "evt_1", "PAGE_VIEW");
  const b = planTouchpoint("", "nlz_ref_code=PRIYA10", "evt_2", "PAGE_VIEW");
  const urlSame = planTouchpoint("?ref=priya10", "", "evt_1", "PAGE_VIEW");
  const other = planTouchpoint("?ref=priya10&placementId=bio", "", "evt_1", "PAGE_VIEW");
  assert.equal(a?.urlCode, null);
  assert.equal(a?.payload.code, "PRIYA10");
  assert.notEqual(a?.guardKey, b?.guardKey, "a different event is a new touch");
  assert.equal(a?.guardKey, urlSame?.guardKey, "same event + code (case-insensitive): sent once");
  assert.notEqual(a?.guardKey, other?.guardKey, "a different placement is a new touch");
  assert.equal(readRefCodeCookie("nlz_ref_code=%E0%A4"), null, "bad encoding ignored");
});

test("sendTouchpoint uses sendBeacon (JSON blob), falls back to fetch keepalive", async () => {
  const g = globalThis as unknown as { navigator?: unknown; fetch: typeof fetch };
  const realFetch = g.fetch;
  const realNav = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const beacons: { url: string; type: string; body: string }[] = [];
  const fetches: RequestInit[] = [];
  g.fetch = (async (_u: unknown, init?: RequestInit) => {
    fetches.push(init ?? {});
    return new Response("{}");
  }) as typeof fetch;
  try {
    let accept = true;
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: {
        sendBeacon: (url: string, blob: Blob) => {
          void blob.text().then((t) => beacons.push({ url, type: blob.type, body: t }));
          return accept;
        }
      }
    });
    sendTouchpoint({ code: "PRIYA10", eventId: "evt_1", touchType: "PAGE_VIEW" });
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(beacons.length, 1);
    assert.equal(beacons[0].url, "/api/tracking/touchpoint");
    assert.equal(beacons[0].type, "application/json");
    assert.equal(JSON.parse(beacons[0].body).code, "PRIYA10");
    assert.equal(fetches.length, 0);
    accept = false; // queue full -> fetch keepalive
    sendTouchpoint({ code: "PRIYA10", eventId: "evt_1", touchType: "PAGE_VIEW" });
    assert.equal(fetches.length, 1);
    assert.equal(fetches[0].keepalive, true);
  } finally {
    g.fetch = realFetch;
    if (realNav) Object.defineProperty(globalThis, "navigator", realNav);
  }
});

test("ReferralTracker: sessionStorage guard, beacon, ref cookie kept; endpoint keeps attribution", () => {
  const c = code("src/components/ReferralTracker.tsx");
  assert.match(c, /planTouchpoint\(window\.location\.search, document\.cookie, eventId, touchType\)/);
  assert.match(c, /sessionStorage\.getItem\(plan\.guardKey\)\) return;/);
  assert.match(c, /sendTouchpoint\(plan\.payload\)/);
  assert.match(c, /REF_CODE_COOKIE\}=\$\{encodeURIComponent\(plan\.urlCode\.toUpperCase\(\)\)\}/);
  assert.doesNotMatch(c, /fetch\(/);
  const route = code("src/app/api/tracking/touchpoint/route.ts");
  assert.match(route, /checkSharedRateLimit\(`touch:\$\{ip\}`/, "rate limited");
  assert.match(route, /recordReferralTouchpoint\(body,/);
  assert.match(route, /response\.cookies\.set\("nlz_ref_visitor"/, "visitor cookie still issued (booking attribution)");
});
