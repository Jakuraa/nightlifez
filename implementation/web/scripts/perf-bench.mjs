#!/usr/bin/env node
/**
 * Server-side latency benchmark for the hot paths (R1). Signs in a synthetic buyer and the
 * synthetic organiser through the Preview OTP flow, then times each endpoint N times
 * (sequentially, after one warm-up) and prints median / p90 TTFB in ms as JSON.
 *
 *   E2E_BASE_URL=http://127.0.0.1:3300 BENCH_SAMPLES=9 node scripts/perf-bench.mjs
 *
 * Only for local or Preview servers that expose the synthetic OTP; never production.
 */
const BASE = (process.env.E2E_BASE_URL || "http://127.0.0.1:3300").replace(/\/$/, "");
const N = Number(process.env.BENCH_SAMPLES || 9);
const EVENT = process.env.BENCH_EVENT_SLUG || "solstice-soundwave-bengaluru-2026";
const BUYER = process.env.BENCH_BUYER_PHONE || "9876500001";
const ORGANISER = process.env.BENCH_ORGANISER_PHONE || "9876500005";
if (/nightlifez\.com/.test(BASE)) throw new Error("perf-bench must not run against production");

async function login(phone) {
  const req = await fetch(`${BASE}/api/auth/otp/request`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone, countryCode: "+91", purpose: "LOGIN" })
  });
  const r = await req.json();
  if (!r.previewSyntheticOtp) throw new Error(`no synthetic OTP for ${phone}: ${JSON.stringify(r)}`);
  const ver = await fetch(`${BASE}/api/auth/otp/verify`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ challengeId: r.challengeId, code: r.previewSyntheticOtp, phone, countryCode: "+91" })
  });
  if (!ver.ok) throw new Error(`verify ${phone}: ${ver.status} ${await ver.text()}`);
  const cookie = ver.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  return cookie;
}

async function time(path, cookie) {
  const t0 = performance.now();
  const res = await fetch(`${BASE}${path}`, { headers: cookie ? { cookie } : {}, redirect: "manual" });
  const ttfb = performance.now() - t0;
  await res.arrayBuffer();
  return { ttfb, status: res.status };
}

const pct = (xs, p) => xs.slice().sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(p * xs.length))];

const buyer = await login(BUYER);
const organiser = await login(ORGANISER);
const targets = [
  ["home", "/", null],
  ["events", "/events", null],
  ["event detail", `/events/${EVENT}`, null],
  ["book page", `/events/${EVENT}/book`, null],
  ["api/events", "/api/events", null],
  ["quote poll (anon)", `/api/checkout/quote?eventSlug=${EVENT}`, null],
  ["auth/me (buyer)", "/api/auth/me", buyer],
  ["my bookings (buyer)", "/api/bookings", buyer],
  ["organiser overview", "/api/organiser/overview", organiser],
  ["health", "/api/health", null]
];
const out = {};
for (const [name, path, cookie] of targets) {
  await time(path, cookie); // warm-up (compiles route, warms pool)
  const xs = [];
  let status = 0;
  for (let i = 0; i < N; i++) {
    const r = await time(path, cookie);
    xs.push(r.ttfb);
    status = r.status;
  }
  out[name] = { status, medianMs: Math.round(pct(xs, 0.5)), p90Ms: Math.round(pct(xs, 0.9)) };
}
console.log(JSON.stringify({ base: BASE, samples: N, results: out }, null, 2));
