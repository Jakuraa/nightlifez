#!/usr/bin/env node
// Creates the production Hyperdrive config (Cloudflare API, account 56bbee…) from DATABASE_URL
// and writes its ID into wrangler.production.jsonc. The password goes in the HTTPS request body
// only: never argv (unlike `wrangler hyperdrive create --connection-string`), never printed.
//   node scripts/cf-prod/hyperdrive.mjs
// Needs `npx wrangler login` on the account that owns nightlifez.com.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { CF_ACCOUNT_ID, SNAPSHOT_REPORT, dbHostInfo, fail, readJson, readSecrets, secretsFingerprint } from "./common.mjs";

const CONFIG = new URL("../../wrangler.production.jsonc", import.meta.url);
const NAME = "nightlifez-prod-pg";

const s = readSecrets();
const snap = readJson(SNAPSHOT_REPORT);
if (!snap?.ok || snap.fingerprint !== secretsFingerprint(s)) fail("Run snapshot.mjs successfully first.");

let token;
try {
  const out = execFileSync("npx", ["wrangler", "auth", "token", "--json"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    env: { ...process.env, WRANGLER_HIDE_BANNER: "true" }
  });
  const j = JSON.parse(out.slice(out.indexOf("{")));
  token = j.token ?? j.apiToken ?? j.oauthToken ?? j.value;
} catch {}
if (!token) fail("Could not get a Cloudflare token. Run: npx wrangler login (choose the account that owns nightlifez.com).");

const cf = async (method, path, body) => {
  const r = await fetch(`https://api.cloudflare.com/client/v4${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.success === false) throw new Error(`Cloudflare API ${method} ${path} → ${r.status} ${JSON.stringify(j.errors ?? [])}`);
  return j.result;
};

const list = await cf("GET", `/accounts/${CF_ACCOUNT_ID}/hyperdrive/configs`).catch((e) =>
  fail(`Cannot reach account ${CF_ACCOUNT_ID} with this login (${e.message}). Sign wrangler in to the nightlifez.com account.`)
);
const info = dbHostInfo(s.DATABASE_URL);
const origin = {
  scheme: "postgres",
  // Hyperdrive pools connections itself, so it connects to Neon's direct (non-pooler) host.
  host: info.host.replace("-pooler.", "."),
  port: info.port,
  database: info.database,
  user: info.user,
  password: decodeURIComponent(new URL(s.DATABASE_URL).password)
};
if (/preview/i.test(origin.database)) fail("Refusing: that is a preview database.");

let cfg = list.find((c) => c.name === NAME);
if (cfg) {
  if (cfg.origin?.host !== origin.host || cfg.origin?.database !== origin.database)
    fail(`A Hyperdrive config named ${NAME} already exists for a different origin. Inspect it in the dashboard first.`);
  cfg = await cf("PATCH", `/accounts/${CF_ACCOUNT_ID}/hyperdrive/configs/${cfg.id}`, { origin, caching: { disabled: true } });
  console.log(`✓ Updated existing Hyperdrive config ${NAME} (${cfg.id})`);
} else {
  // Query caching off: payment, booking and scan state must never be served stale.
  cfg = await cf("POST", `/accounts/${CF_ACCOUNT_ID}/hyperdrive/configs`, { name: NAME, origin, caching: { disabled: true } });
  console.log(`✓ Created Hyperdrive config ${NAME} (${cfg.id}) → ${origin.database} on ${origin.host.replace(/^[^.]+/, "<endpoint>")}, caching off`);
}

const text = readFileSync(CONFIG, "utf8");
const next = text.replace(/("binding": "HYPERDRIVE", "id": ")[^"]+(")/, `$1${cfg.id}$2`);
writeFileSync(CONFIG, next);
console.log(`✓ wrangler.production.jsonc now binds HYPERDRIVE → ${cfg.id}`);
console.log("Next: node scripts/cf-prod/deploy.mjs");
