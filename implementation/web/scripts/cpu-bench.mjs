#!/usr/bin/env node
/**
 * CPU per request for the hot paths (Fluid Active CPU audit, Dec 2026).
 *
 * Vercel's per-route CPU metrics need Observability Plus, so this measures the same thing on a
 * local production build: the server process tree's CPU time (user+sys, from `ps`) consumed
 * across N sequential requests to one route, divided by N. Run it against `next start` for
 * the base commit and for the branch, with the same database.
 *
 *   BENCH_SERVER_PID=<pid of next start> E2E_BASE_URL=http://127.0.0.1:3300 node scripts/cpu-bench.mjs
 *
 * It signs in a synthetic buyer through the Preview OTP flow and creates one real WAITING
 * booking (hold + "I've paid") so the checkout poll is measured on its real path.
 * Only for local or Preview servers that expose the synthetic OTP; never production.
 */
import { execFileSync } from "node:child_process";

const BASE = (process.env.E2E_BASE_URL || "http://127.0.0.1:3300").replace(/\/$/, "");
const N = Number(process.env.BENCH_REQUESTS || 200);
const PID = Number(process.env.BENCH_SERVER_PID || 0);
const EVENT = process.env.BENCH_EVENT_SLUG || "solstice-soundwave-bengaluru-2026";
const BUYER = process.env.BENCH_BUYER_PHONE || "9876500001";
if (/nightlifez\.com/.test(BASE)) throw new Error("cpu-bench must not run against production");
if (!PID) throw new Error("Set BENCH_SERVER_PID to the server's pid");

function treePids(root) {
  const out = [root];
  for (let i = 0; i < out.length; i++) {
    try {
      const kids = execFileSync("pgrep", ["-P", String(out[i])], { encoding: "utf8" }).trim().split(/\s+/).filter(Boolean);
      out.push(...kids.map(Number));
    } catch {
      /* no children */
    }
  }
  return out;
}

/** CPU seconds (user+sys) of the server process tree. `ps` TIME is [[dd-]hh:]mm:ss.cc. */
function cpuSeconds() {
  const raw = execFileSync("ps", ["-o", "time=", "-p", treePids(PID).join(",")], { encoding: "utf8" });
  let total = 0;
  for (const line of raw.trim().split("\n")) {
    const parts = line.trim().split(":").map(Number);
    total += parts.reduce((acc, x) => acc * 60 + x, 0);
  }
  return total;
}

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
  return ver.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
}

async function waitingBooking(cookie) {
  const ev = await (await fetch(`${BASE}/api/checkout/quote?eventSlug=${EVENT}`)).json();
  const tier = ev.tiers.find((t) => t.remaining > 2 && t.priceInr > 0);
  const res = await fetch(`${BASE}/api/bookings`, {
    method: "POST",
    headers: { "Content-Type": "application/json", cookie },
    body: JSON.stringify({
      eventSlug: EVENT,
      attendeeName: "Cpu Bench",
      attendeeEmail: "",
      attendeePhone: `+91${BUYER}`,
      items: [{ tierId: tier.id, quantity: 1 }],
      paymentChannel: "ORGANISER_UPI",
      idempotencyKey: `cpu-bench-${Date.now()}`
    })
  });
  const body = await res.json();
  if (!res.ok) throw new Error(`booking: ${res.status} ${JSON.stringify(body)}`);
  const paid = await fetch(`${BASE}/api/checkout/ticket/${body.booking.id}/paid`, {
    method: "POST",
    headers: { "Content-Type": "application/json", cookie },
    body: JSON.stringify({ payerName: "Cpu Bench" })
  });
  if (!paid.ok) throw new Error(`paid: ${paid.status} ${await paid.text()}`);
  return { id: body.booking.id, tierId: tier.id };
}

const median = (xs) => xs.slice().sort((a, b) => a - b)[Math.floor(xs.length / 2)];

const buyer = await login(BUYER);
const wb = await waitingBooking(buyer);
const targets = [
  ["checkout poll (waiting)", `/api/checkout/ticket/${wb.id}`, buyer],
  ["quote poll", `/api/checkout/quote?eventSlug=${EVENT}&tierId=${wb.tierId}&quantity=1`, null],
  ["my bookings", "/api/bookings", buyer],
  ["api/events", "/api/events", null],
  ["api/events/[slug]", `/api/events/${EVENT}`, null],
  ["api/locations?q=ben", "/api/locations?q=ben", null],
  ["home", "/", null],
  ["events", "/events", null],
  ["event page", `/events/${EVENT}`, null],
  ["book page", `/events/${EVENT}/book`, null]
];

const out = {};
for (const [name, path, cookie] of targets) {
  const headers = cookie ? { cookie } : {};
  for (let i = 0; i < 5; i++) await (await fetch(`${BASE}${path}`, { headers, redirect: "manual" })).arrayBuffer();
  const ttfb = [];
  let status = 0;
  const c0 = cpuSeconds();
  for (let i = 0; i < N; i++) {
    const t0 = performance.now();
    const res = await fetch(`${BASE}${path}`, { headers, redirect: "manual" });
    ttfb.push(performance.now() - t0);
    status = res.status;
    await res.arrayBuffer();
  }
  const c1 = cpuSeconds();
  out[name] = { status, cpuMsPerReq: +(((c1 - c0) * 1000) / N).toFixed(2), medianTtfbMs: +median(ttfb).toFixed(1) };
  console.error(name, JSON.stringify(out[name]));
}
console.log(JSON.stringify({ base: BASE, requests: N, results: out }, null, 2));
