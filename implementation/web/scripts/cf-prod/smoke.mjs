#!/usr/bin/env node
// Production smoke checks against a deployed Worker (workers.dev before cutover, the domain after).
//   node scripts/cf-prod/smoke.mjs https://nightlifez-portal.<subdomain>.workers.dev
// Reads the verify token, app secret and cron secret from the owner's 0600 file; prints none.
// Side effects: one authenticated cron sweep (exactly what the */5 trigger runs anyway) and one
// signed no-op webhook (no entries, so nothing is stored or sent).
import { createHmac, randomBytes } from "node:crypto";
import { readSecrets, redactor, writePrivateJson, PROD_DIR } from "./common.mjs";
import { join } from "node:path";

const base = (process.argv[2] || "").replace(/\/$/, "");
if (!/^https:\/\//.test(base)) {
  console.error("Usage: node scripts/cf-prod/smoke.mjs https://<worker host>");
  process.exit(2);
}
const s = readSecrets();
const redact = redactor(s);
const results = [];

async function check(name, fn) {
  const t0 = Date.now();
  try {
    const detail = await fn();
    results.push({ name, ok: true, ms: Date.now() - t0, detail });
    console.log(`✓ ${name} (${Date.now() - t0} ms)${detail ? ` — ${redact(detail)}` : ""}`);
  } catch (err) {
    results.push({ name, ok: false, ms: Date.now() - t0, detail: redact(err?.message ?? String(err)) });
    console.log(`✘ ${name} — ${redact(err?.message ?? err)}`);
  }
}
const get = (p, init) => fetch(base + p, { redirect: "manual", ...init });
const expect = (cond, msg) => {
  if (!cond) throw new Error(msg);
};

await check("health: production DB, identity matches", async () => {
  const r = await get("/api/health");
  const j = await r.json().catch(() => ({}));
  expect(r.status === 200 && j.ok === true && j.database === "postgres-connected", `status ${r.status} ${JSON.stringify(j)}`);
  expect(j.expectedDatabaseMatches === true, "NIGHTLIFEZ_EXPECTED_DATABASE did not match");
  return "postgres-connected, expectedDatabaseMatches=true";
});
for (const p of ["/", "/events"]) {
  await check(`page ${p} renders`, async () => {
    const r = await get(p);
    expect(r.status === 200, `status ${r.status}`);
  });
}
await check("webhook GET challenge with the production verify token", async () => {
  const c = randomBytes(6).toString("hex");
  const q = new URLSearchParams({ "hub.mode": "subscribe", "hub.verify_token": s.WHATSAPP_WEBHOOK_VERIFY_TOKEN, "hub.challenge": c });
  const r = await get(`/api/webhooks/whatsapp?${q}`);
  expect(r.status === 200 && (await r.text()) === c, `status ${r.status}`);
});
await check("webhook GET with a wrong token is refused (403)", async () => {
  const r = await get(`/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=wrong-${Date.now()}&hub.challenge=1`);
  expect(r.status === 403, `status ${r.status}`);
});
const noop = JSON.stringify({ object: "whatsapp_business_account", entry: [] });
await check("webhook POST signed with the app secret is accepted", async () => {
  const sig = "sha256=" + createHmac("sha256", s.WHATSAPP_APP_SECRET).update(noop).digest("hex");
  const r = await get("/api/webhooks/whatsapp", { method: "POST", body: noop, headers: { "content-type": "application/json", "x-hub-signature-256": sig } });
  expect(r.status === 200, `status ${r.status}`);
});
await check("webhook POST with a bad signature is refused (401)", async () => {
  const r = await get("/api/webhooks/whatsapp", {
    method: "POST",
    body: noop,
    headers: { "content-type": "application/json", "x-hub-signature-256": "sha256=" + "0".repeat(64) }
  });
  expect(r.status === 401, `status ${r.status}`);
});
await check("cron without the secret is refused (401)", async () => {
  const r = await get("/api/cron/expire-holds");
  expect(r.status === 401, `status ${r.status}`);
});
await check("cron with the Worker's CRON_SECRET runs", async () => {
  const r = await get("/api/cron/expire-holds", { headers: { authorization: `Bearer ${s.CRON_SECRET}` } });
  const j = await r.json().catch(() => ({}));
  expect(r.status === 200, `status ${r.status} ${JSON.stringify(j).slice(0, 200)}`);
  return JSON.stringify(j).slice(0, 160);
});
await check("pass PDF without a session is not served", async () => {
  const r = await get("/api/bookings/does-not-exist/passes/pdf");
  expect([401, 403, 404].includes(r.status) && !(r.headers.get("content-type") || "").includes("pdf"), `status ${r.status}`);
  return `status ${r.status}`;
});
await check("staff QR scan without a session is refused", async () => {
  const r = await get("/api/staff/scan", { method: "POST", body: JSON.stringify({ qrToken: "NLZ1.a.b.c.d" }), headers: { "content-type": "application/json" } });
  expect([401, 403].includes(r.status), `status ${r.status}`);
  return `status ${r.status}`;
});
await check("organiser Catalog API without a session is refused", async () => {
  const r = await get("/api/organiser/whatsapp-catalog");
  expect([401, 403].includes(r.status), `status ${r.status}`);
  return `status ${r.status}`;
});

const ok = results.every((r) => r.ok);
const file = join(PROD_DIR, `smoke-${new URL(base).hostname}-${Date.now()}.json`);
writePrivateJson(file, { base, at: new Date().toISOString(), ok, results });
console.log(`\n${ok ? "✓ All smoke checks passed" : "✘ Smoke checks FAILED"} (${results.filter((r) => r.ok).length}/${results.length}). Report: ${file}`);
console.log("CPU time: Cloudflare dashboard → Workers & Pages → nightlifez-portal → Metrics → CPU time (p50/p99).");
process.exit(ok ? 0 : 1);
