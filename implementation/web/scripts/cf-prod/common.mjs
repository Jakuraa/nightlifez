// Shared helpers for the Cloudflare production release scripts (docs/cloudflare-production.md).
// Rule for every script here: a secret value is never printed, logged, put in argv or written
// anywhere except the owner's 0600 files under PROD_DIR.
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";

export const CF_ACCOUNT_ID = "56bbee1ae042d8a991d6d8b5eddad865"; // owns the nightlifez.com zone
export const NEON_PROJECT_ID = "misty-rain-95375143"; // production Neon project
export const META_APP_ID = "1454741800175905"; // NIGHTLIFEZ Meta app
export const EXPECTED_PHONE_NUMBER_ID = "1474079892450993"; // +91 93604 03302
export const WORKER_NAME = "nightlifez-portal";

export const PROD_DIR = process.env.NIGHTLIFEZ_PROD_DIR || join(homedir(), ".nightlifez-prod");
export const SECRETS_FILE = join(PROD_DIR, "worker-secrets.json"); // uploaded to the Worker
export const NEON_FILE = join(PROD_DIR, "neon.json"); // NEVER uploaded to the Worker
export const VERIFY_REPORT = join(PROD_DIR, "verify-report.json"); // no secrets
export const SNAPSHOT_REPORT = join(PROD_DIR, "snapshot-report.json"); // no secrets

/** The six values the owner supplies. Auth/session MUST be the existing production values. */
export const OWNER_SECRETS = [
  "DATABASE_URL",
  "NIGHTLIFEZ_AUTH_SECRET",
  "NIGHTLIFEZ_SESSION_SECRET",
  "WHATSAPP_ACCESS_TOKEN",
  "WHATSAPP_APP_SECRET",
  "WHATSAPP_WEBHOOK_VERIFY_TOKEN"
];

/** Non-sensitive production settings carried over unchanged from the old host's config. */
export const CARRY_OVER = [
  "WHATSAPP_ENABLED",
  "WHATSAPP_PHONE_NUMBER_ID",
  "WHATSAPP_API_VERSION",
  "WHATSAPP_OTP_TEMPLATE_NAME",
  "WHATSAPP_OTP_TEMPLATE_LANGUAGE",
  "WHATSAPP_OTP_BUTTON_TYPE",
  "NIGHTLIFEZ_SMS_PROVIDER",
  "NIGHTLIFEZ_INITIAL_ADMIN_PHONE",
  "UPI_ONE_TAP_INTENT_ENABLED",
  "SMS_WEBHOOK_TOKEN"
];
export const REQUIRED_CARRY_OVER = ["WHATSAPP_ENABLED", "WHATSAPP_PHONE_NUMBER_ID", "WHATSAPP_API_VERSION"];

export function ensureProdDir() {
  if (!existsSync(PROD_DIR)) mkdirSync(PROD_DIR, { recursive: true, mode: 0o700 });
  chmodSync(PROD_DIR, 0o700);
}

export function writePrivateJson(path, value) {
  ensureProdDir();
  writeFileSync(path, JSON.stringify(value, null, 2) + "\n", { mode: 0o600 });
  chmodSync(path, 0o600);
}

export function readJson(path) {
  if (!existsSync(path)) return null;
  return JSON.parse(readFileSync(path, "utf8"));
}

export function readSecrets() {
  const s = readJson(SECRETS_FILE);
  if (!s) fail(`No secrets file at ${SECRETS_FILE}. Run scripts/cf-prod/collect-secrets.mjs first.`);
  return s;
}

/** Fingerprint of the secrets file, so a report proves which secrets it checked (not reversible). */
export function secretsFingerprint(secrets) {
  const canonical = JSON.stringify(Object.keys(secrets).sort().map((k) => [k, secrets[k]]));
  return createHash("sha256").update(canonical).digest("hex").slice(0, 16);
}

/** Replace every secret value (and the DB password) in text with [REDACTED]. */
export function redactor(secrets) {
  const values = new Set();
  for (const v of Object.values(secrets)) if (typeof v === "string" && v.length >= 6) values.add(v);
  try {
    const u = new URL(secrets.DATABASE_URL);
    if (u.password) values.add(decodeURIComponent(u.password)).add(u.password);
  } catch {}
  const list = [...values].sort((a, b) => b.length - a.length);
  return (text) => {
    let out = String(text);
    for (const v of list) out = out.split(v).join("[REDACTED]");
    return out;
  };
}

/** Prompt without echoing what is typed or pasted. */
export function promptHidden(question) {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    let muted = false;
    rl._writeToOutput = (s) => {
      if (!muted) rl.output.write(s);
    };
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write("\n");
      resolve(answer.trim());
    });
    muted = true;
  });
}

export function promptVisible(question) {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    rl.question(question, (a) => {
      rl.close();
      resolve(a.trim());
    });
  });
}

export function fail(message) {
  console.error(`\n✘ STOP: ${message}`);
  process.exit(1);
}

export function dbHostInfo(databaseUrl) {
  const u = new URL(databaseUrl);
  return {
    host: u.hostname,
    port: Number(u.port || 5432),
    database: decodeURIComponent(u.pathname.replace(/^\//, "")),
    user: decodeURIComponent(u.username),
    endpointId: (u.hostname.match(/^(ep-[a-z0-9-]+?)(-pooler)?\./) || [])[1] || null
  };
}

/**
 * A read-only pg client: everything runs inside one READ ONLY transaction (which also pins one
 * backend through a transaction-mode pooler). close() rolls it back; nothing is ever written.
 */
export async function readOnlyClient(databaseUrl) {
  const { default: pg } = await import("pg");
  const u = new URL(databaseUrl);
  u.searchParams.delete("sslmode");
  u.searchParams.delete("channel_binding");
  const client = new pg.Client({ connectionString: u.toString(), ssl: { rejectUnauthorized: true }, connectionTimeoutMillis: 15000 });
  await client.connect();
  await client.query("BEGIN TRANSACTION READ ONLY");
  client.close = async () => {
    await client.query("ROLLBACK").catch(() => {});
    await client.end();
  };
  return client;
}

export const INTEGRITY_TABLES = [
  "users",
  "organizations",
  "organiser_payment_profiles",
  "ticket_tiers",
  "bookings",
  "booking_items",
  "booking_attendees",
  "payment_records",
  "payment_orders",
  "tickets",
  "ticket_scan_logs",
  "trip_bookings"
];

/** Row counts plus newest-row markers: identical numbers on two databases = same data. */
export async function integritySnapshot(client) {
  const out = {};
  for (const t of INTEGRITY_TABLES) {
    const exists = await client.query("SELECT to_regclass($1) IS NOT NULL AS ok", [`public.${t}`]);
    if (!exists.rows[0].ok) {
      out[t] = null;
      continue;
    }
    const hasCreated = await client.query(
      "SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name=$1 AND column_name='created_at'",
      [t]
    );
    const q = hasCreated.rowCount
      ? `SELECT count(*)::bigint AS n, max(created_at)::text AS newest FROM ${t}`
      : `SELECT count(*)::bigint AS n, NULL::text AS newest FROM ${t}`;
    const r = await client.query(q);
    out[t] = { rows: Number(r.rows[0].n), newest: r.rows[0].newest };
  }
  return out;
}
