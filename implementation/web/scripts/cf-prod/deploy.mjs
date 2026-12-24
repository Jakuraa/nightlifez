#!/usr/bin/env node
// Builds and deploys the PRODUCTION Worker to workers.dev only (no custom domain), then runs the
// smoke checks. Refuses to start unless every earlier gate passed on the current secrets.
//   node scripts/cf-prod/deploy.mjs
//
// Gates: verified secrets · verified snapshot (< 12 h old) · Hyperdrive bound · wrangler signed in
// to the nightlifez.com account · clean git tree.
// The build uses the production DATABASE_URL (public pages prerender from it) and, being a
// production-mode build, applies the reviewed additive schema bootstrap. Row counts of every
// protected table are compared with the snapshot afterwards; any difference stops the deploy.
// Output is redacted; secrets go to Cloudflare with --secrets-file, never argv.
import { execFileSync, spawn } from "node:child_process";
import { createWriteStream, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  CF_ACCOUNT_ID,
  PROD_DIR,
  SECRETS_FILE,
  SNAPSHOT_REPORT,
  VERIFY_REPORT,
  WORKER_NAME,
  fail,
  integritySnapshot,
  promptVisible,
  readJson,
  readOnlyClient,
  readSecrets,
  redactor,
  secretsFingerprint
} from "./common.mjs";

const WEB = new URL("../../", import.meta.url).pathname;
const s = readSecrets();
const fp = secretsFingerprint(s);
const redact = redactor(s);

// ── Gates ────────────────────────────────────────────────────────────────────
const verify = readJson(VERIFY_REPORT);
if (!verify?.ok || verify.fingerprint !== fp) fail("Secrets are not verified (run verify-secrets.mjs).");
const snap = readJson(SNAPSHOT_REPORT);
if (!snap?.ok || snap.fingerprint !== fp) fail("No verified snapshot for these secrets (run snapshot.mjs).");
if (Date.now() - Date.parse(snap.at) > 12 * 3600_000) fail("Snapshot is older than 12 hours. Take a fresh one (snapshot.mjs).");
const config = readFileSync(join(WEB, "wrangler.production.jsonc"), "utf8");
if (config.includes("HYPERDRIVE_ID_PLACEHOLDER")) fail("Hyperdrive is not bound (run hyperdrive.mjs).");
if (!/"NIGHTLIFEZ_ENV": "production"/.test(config)) fail("wrangler.production.jsonc must set NIGHTLIFEZ_ENV=production.");
const who = execFileSync("npx", ["wrangler", "whoami"], { cwd: WEB, encoding: "utf8", env: { ...process.env, WRANGLER_HIDE_BANNER: "true" } });
if (!who.includes(CF_ACCOUNT_ID)) fail(`wrangler is not signed in to account ${CF_ACCOUNT_ID} (the nightlifez.com account). Run: npx wrangler login`);
const dirty = execFileSync("git", ["status", "--porcelain", "--", ".", ":!wrangler.production.jsonc"], { cwd: WEB, encoding: "utf8" }).trim();
if (dirty) fail(`Working tree has uncommitted changes:\n${dirty}`);
const commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: WEB, encoding: "utf8" }).trim();
console.log(`✓ Gates passed — commit ${commit}, database "${snap.database}", snapshot ${snap.snapshotBranch?.name}`);

// ── Owner approval of the production migration ──────────────────────────────
// The build (and the Worker's first request) applies the schema bootstrap to production.
console.log(`
Production migration to be applied to "${snap.database}" (schema nlz-2026-12-25-organiser-marketplace-v1):
  + communication_outbox: booking_id, message_kind (default 'TEMPLATE_TEXT'), send_started_at,
    provider_attempted_at, recipient_user_id — all nullable or defaulted
  + new tables whatsapp_catalog_products, whatsapp_inbound_messages, whatsapp_checkouts (+ indexes)
  - nothing dropped, renamed, truncated or deleted; existing rows untouched
  Production cleanup unchanged from the live release (QA accounts suspended, seed events private).
  Backup: Neon branch ${snap.snapshotBranch?.name} (verified identical row counts at ${snap.at}).
  Rollback: Neon Console → production branch → Restore → from ${snap.snapshotBranch?.name}.`);
const expected = `APPROVE MIGRATION ${snap.snapshotBranch?.name}`;
const typed = process.env.NIGHTLIFEZ_MIGRATION_APPROVAL ?? (await promptVisible(`\nType exactly "${expected}" to approve, anything else stops: `));
if (typed !== expected) fail("Migration not approved. Nothing was built or deployed.");
console.log("✓ Migration approved by the owner");

// ── Run a command with redacted output ──────────────────────────────────────
const log = createWriteStream(join(PROD_DIR, `deploy-${Date.now()}.log`), { mode: 0o600 });
function run(cmd, args, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd: WEB, env, stdio: ["ignore", "pipe", "pipe"] });
    const pipe = (stream) => {
      let buf = "";
      stream.on("data", (d) => {
        buf += d.toString();
        const lines = buf.split("\n");
        buf = lines.pop();
        for (const l of lines) {
          const out = redact(l);
          log.write(out + "\n");
          process.stdout.write(out + "\n");
        }
      });
      stream.on("end", () => buf && process.stdout.write(redact(buf) + "\n"));
    };
    pipe(child.stdout);
    pipe(child.stderr);
    child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} ${args[0]} exited ${code}`))));
  });
}

const baseEnv = { ...process.env, WRANGLER_HIDE_BANNER: "true" };
for (const k of Object.keys(baseEnv)) if (k.startsWith("VERCEL")) delete baseEnv[k];

// ── Build ────────────────────────────────────────────────────────────────────
console.log("\n▶ Building (OpenNext, production mode, production database)…");
await run("npx", ["opennextjs-cloudflare", "build", "-c", "wrangler.production.jsonc"], {
  ...baseEnv,
  NODE_ENV: "production",
  NIGHTLIFEZ_ENV: "production",
  DATABASE_URL: s.DATABASE_URL,
  NIGHTLIFEZ_AUTH_SECRET: s.NIGHTLIFEZ_AUTH_SECRET,
  NIGHTLIFEZ_SESSION_SECRET: s.NIGHTLIFEZ_SESSION_SECRET
});

// ── Protected data unchanged? ───────────────────────────────────────────────
const c = await readOnlyClient(s.DATABASE_URL);
const now = await integritySnapshot(c);
const mig = (await c.query("SELECT version FROM schema_migrations ORDER BY applied_at DESC LIMIT 1")).rows[0]?.version;
const newTables = (
  await c.query("SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_name LIKE 'whatsapp_%' ORDER BY 1")
).rows.map((r) => r.table_name);
await c.close();
const changed = Object.keys(snap.before).filter((t) => (snap.before[t]?.rows ?? null) !== (now[t]?.rows ?? null));
console.log(`\nSchema version now: ${mig}; WhatsApp tables: ${newTables.join(", ") || "none"}`);
if (changed.length) fail(`Protected row counts changed during the build: ${changed.join(", ")}. Not deploying; compare with snapshot ${snap.snapshotBranch?.name}.`);
console.log("✓ Users, bookings, payments, tickets and the other protected tables are unchanged");

// ── Deploy (workers.dev only) ───────────────────────────────────────────────
console.log("\n▶ Deploying Worker nightlifez-portal (workers.dev only; no routes, no custom domain)…");
await run(
  "npx",
  ["wrangler", "deploy", "-c", "wrangler.production.jsonc", "--secrets-file", SECRETS_FILE, "--var", `NIGHTLIFEZ_EXPECTED_DATABASE:${snap.database}`],
  baseEnv
);

const sub = execFileSync("npx", ["wrangler", "deployments", "list", "--name", WORKER_NAME], { cwd: WEB, encoding: "utf8", env: baseEnv });
console.log(redact(sub.split("\n").slice(0, 8).join("\n")));
const url = process.env.NIGHTLIFEZ_WORKER_URL || `https://${WORKER_NAME}.satelinkinternet.workers.dev`;
console.log(`\n▶ Smoke checks against ${url}`);
let smokeOk = true;
await run("node", ["scripts/cf-prod/smoke.mjs", url], baseEnv).catch(() => (smokeOk = false));

// The schema bootstrap may run on the Worker's first database request instead of at build time:
// check the protected tables again now that the smoke checks have exercised it.
const c2 = await readOnlyClient(s.DATABASE_URL);
const after = await integritySnapshot(c2);
const mig2 = (await c2.query("SELECT version FROM schema_migrations ORDER BY applied_at DESC LIMIT 1")).rows[0]?.version;
await c2.close();
const changed2 = Object.keys(snap.before).filter((t) => (snap.before[t]?.rows ?? null) !== (after[t]?.rows ?? null));
console.log(`Schema version after first requests: ${mig2}`);
if (changed2.length) fail(`Protected row counts changed after deploy: ${changed2.join(", ")}. Investigate against snapshot ${snap.snapshotBranch?.name}.`);
console.log("✓ Protected tables still unchanged after the Worker's first requests");
if (!smokeOk) fail("Smoke checks failed — see above. nightlifez.com is unchanged.");
console.log("\nDeployed to workers.dev. nightlifez.com is unchanged. Next: the manual checks in docs/cloudflare-production.md §5.");
