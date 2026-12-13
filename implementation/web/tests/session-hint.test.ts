/**
 * Fix 3 (perf/zero-cost-browsing): anonymous browsers make no session calls. The nlz_si hint
 * (script-readable, non-sensitive) is set on sign-in and cleared on sign-out/expiry; without it
 * the browser skips /api/auth/me, /api/saved and the user's RSVPs. The server still decides.
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { DEMO_SESSION_COOKIE_NAME, SESSION_COOKIE_NAME } from "../src/lib/auth.ts";
import { getClientSession, hasSignedInHint, resetClientSession } from "../src/lib/clientSession.ts";
import {
  clearSignedInHint,
  cookieStringHasHint,
  setSignedInHint,
  SIGNED_IN_HINT_COOKIE,
  SIGNED_IN_HINT_MAX_AGE_S
} from "../src/lib/signedInHint.ts";

const src = (rel: string) => fs.readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");
const code = (rel: string) => src(rel).replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");

function jar() {
  const calls: { name: string; value: string; opts: Record<string, unknown> }[] = [];
  return { calls, cookies: { set: (name: string, value: string, opts: Record<string, unknown>) => calls.push({ name, value, opts }) } };
}

test("hint cookie: '1', script-readable, lax, 7 days; cleared with max-age 0", () => {
  const set = jar();
  setSignedInHint(set, true);
  assert.deepEqual(set.calls, [
    { name: "nlz_si", value: "1", opts: { httpOnly: false, sameSite: "lax", secure: true, path: "/", maxAge: SIGNED_IN_HINT_MAX_AGE_S } }
  ]);
  assert.equal(SIGNED_IN_HINT_MAX_AGE_S, 60 * 60 * 24 * 7, "same lifetime as the session cookie");
  const clear = jar();
  clearSignedInHint(clear, false);
  assert.equal(clear.calls[0].value, "");
  assert.equal(clear.calls[0].opts.maxAge, 0);
  assert.ok(cookieStringHasHint("a=1; nlz_si=1; b=2"));
  assert.ok(cookieStringHasHint("nlz_si=1"));
  assert.equal(cookieStringHasHint("nlz_si=0"), false);
  assert.equal(cookieStringHasHint("xnlz_si=1"), false);
  assert.equal(cookieStringHasHint(null), false);
});

test("every sign-in sets the hint, sign-out clears it, /api/auth/me keeps it in step", () => {
  for (const f of [
    "src/app/api/auth/otp/verify/route.ts",
    "src/app/api/auth/signin/route.ts",
    "src/app/api/auth/signup/route.ts",
    "src/app/api/auth/host-handoff/route.ts",
    "src/app/api/demo/switch/route.ts"
  ]) {
    const c = code(f);
    assert.match(c, /cookies\.set\(getSessionCookieName\(\)[\s\S]*?\}\);\s*setSignedInHint\(/, `${f} sets nlz_si right after the session cookie`);
  }
  assert.match(code("src/app/api/auth/signout/route.ts"), /clearSignedInHint\(res,/);
  const me = code("src/app/api/auth/me/route.ts");
  assert.match(me, /if \(session\.user && !hinted\) setSignedInHint/);
  assert.match(me, /if \(!session\.user && hinted\) clearSignedInHint/);
  assert.match(me, /"private, no-store"/);
});

test("middleware restores a missing hint from the session cookie's presence only", () => {
  const mw = code("src/middleware.ts");
  assert.match(mw, /const SESSION_COOKIE_NAME = "nlz_session";/);
  assert.match(mw, /const DEMO_SESSION_COOKIE_NAME = "nlz_demo_session";/);
  assert.equal(SESSION_COOKIE_NAME, "nlz_session", "middleware copy matches lib/auth.ts");
  assert.equal(DEMO_SESSION_COOKIE_NAME, "nlz_demo_session", "middleware copy matches lib/auth.ts");
  assert.match(mw, /request\.cookies\.has\(SESSION_COOKIE_NAME\)[\s\S]{0,120}!request\.cookies\.has\(SIGNED_IN_HINT_COOKIE\)/);
  assert.doesNotMatch(mw, /getSession|authStore|getPool/, "no session lookup at the edge");
  assert.equal(SIGNED_IN_HINT_COOKIE, "nlz_si");
});

test("no client component calls /api/auth/me directly except the account (sign-in) page", () => {
  const offenders: string[] = [];
  const walk = (dir: URL) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const u = new URL(e.name + (e.isDirectory() ? "/" : ""), dir);
      if (e.isDirectory()) {
        if (e.name !== "api") walk(u);
      } else if (/\.(tsx?|ts)$/.test(e.name)) {
        const text = fs.readFileSync(u, "utf8");
        if (/fetch\(\s*["'`]\/api\/auth\/me/.test(text)) offenders.push(u.pathname.split("/src/")[1]);
      }
    }
  };
  walk(new URL("../src/", import.meta.url));
  assert.deepEqual(offenders.sort(), ["app/account/page.tsx", "lib/clientSession.ts"]);
});

test("per-user reads on public pages are skipped without the hint", () => {
  assert.match(code("src/components/SaveItemButton.tsx"), /if \(!hasSignedInHint\(\)\) return;\s*fetch\("\/api\/saved"\)/);
  assert.match(code("src/components/EventRsvpPanel.tsx"), /loadExistingUserRsvp = useCallback\(async \(\) => \{\s*if \(!hasSignedInHint\(\)\) return;/);
  assert.match(code("src/components/checkout/useSessionUser.ts"), /getClientSession\(\)/);
  assert.match(code("src/components/InlinePhoneOtpGate.tsx"), /getClientSession\(\)/);
  assert.match(code("src/components/InlinePhoneOtpGate.tsx"), /resetClientSession\(\);\s*onVerified\(verified\)/);
  assert.match(code("src/components/DemoModeBanner.tsx"), /if \(!serverDemoMode && !window\.location\.hostname\.toLowerCase\(\)\.startsWith\("demo\."\)\) return;/);
});

test("getClientSession: no request without the hint; one cached request per tab with it", async () => {
  const g = globalThis as unknown as { document?: { cookie: string }; fetch: typeof fetch };
  const realFetch = g.fetch;
  let calls = 0;
  g.fetch = (async () => {
    calls++;
    return new Response(JSON.stringify({ user: { id: "u1", phone: "+919800000000" } }), { status: 200 });
  }) as typeof fetch;
  try {
    g.document = { cookie: "nlz_preferred_city=goa" };
    resetClientSession();
    assert.equal(hasSignedInHint(), false);
    assert.equal(await getClientSession(), null);
    assert.equal(calls, 0, "anonymous: no /api/auth/me");

    g.document.cookie = "nlz_si=1";
    const a = await getClientSession();
    const b = await getClientSession();
    assert.equal(a?.user?.id, "u1");
    assert.equal(a, b);
    assert.equal(calls, 1, "one lookup per tab");

    // Expired session: the server says no user -> the stale hint is cleared in the browser.
    resetClientSession();
    g.fetch = (async () => {
      calls++;
      return new Response(JSON.stringify({ user: null }), { status: 200 });
    }) as typeof fetch;
    let written = "";
    Object.defineProperty(g.document, "cookie", { configurable: true, get: () => "nlz_si=1", set: (v: string) => (written = v) });
    assert.equal(await getClientSession(), null);
    assert.match(written, /^nlz_si=; path=\/; max-age=0/);
  } finally {
    g.fetch = realFetch;
    delete g.document;
    resetClientSession();
  }
});
