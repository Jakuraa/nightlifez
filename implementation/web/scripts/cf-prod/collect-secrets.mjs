#!/usr/bin/env node
// Collects the production Worker secrets into ~/.nightlifez-prod/worker-secrets.json (mode 600).
// Run in your own terminal:  node scripts/cf-prod/collect-secrets.mjs
//
// - The six owner values are typed or pasted at hidden prompts; nothing is echoed or logged.
// - NIGHTLIFEZ_AUTH_SECRET and NIGHTLIFEZ_SESSION_SECRET must be the EXISTING production values
//   from their original secure source. This script never generates them.
// - The non-sensitive production settings (phone number ID, API version, OTP template, ...) are
//   read from the old host's production config with `vercel env pull` into a 0600 temp file,
//   copied, and the temp file is deleted. Write-only values there come back empty and are skipped.
// - CRON_SECRET is new (it only authenticates this Worker's own scheduler).
// Then run scripts/cf-prod/verify-secrets.mjs.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CARRY_OVER,
  OWNER_SECRETS,
  REQUIRED_CARRY_OVER,
  SECRETS_FILE,
  fail,
  promptHidden,
  readJson,
  writePrivateJson
} from "./common.mjs";

const VERCEL_TEAM = "team_KL8HQkLc8KATs1G9pqQ5o3FZ";
const VERCEL_PROJECT = "prj_JqOYvlhXBkDVBe1S65jffTahoMyK";

function parseDotenv(text) {
  const out = {};
  for (const line of text.split("\n")) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (!m) continue;
    let v = m[2];
    if (v.startsWith('"') && v.endsWith('"')) v = v.slice(1, -1).replace(/\\n/g, "\n").replace(/\\"/g, '"');
    out[m[1]] = v;
  }
  return out;
}

function pullCarryOver() {
  const dir = mkdtempSync(join(tmpdir(), "nlz-carry-"));
  const file = join(dir, "prod.env");
  try {
    execFileSync("vercel", ["env", "pull", file, "--environment=production", "--yes"], {
      stdio: ["ignore", "ignore", "ignore"],
      env: { ...process.env, VERCEL_ORG_ID: VERCEL_TEAM, VERCEL_PROJECT_ID: VERCEL_PROJECT }
    });
    const all = parseDotenv(readFileSync(file, "utf8"));
    const picked = {};
    for (const k of CARRY_OVER) if (all[k]) picked[k] = all[k];
    return picked;
  } catch {
    return null;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const existing = readJson(SECRETS_FILE) || {};
const secrets = { ...existing };

console.log("NIGHTLIFEZ production secrets → " + SECRETS_FILE + " (mode 600)\n");
console.log("Input is hidden. Press Enter to keep a value already in the file.\n");

for (const name of OWNER_SECRETS) {
  const had = existing[name] ? " [set; Enter keeps it]" : "";
  const note =
    name === "NIGHTLIFEZ_AUTH_SECRET" || name === "NIGHTLIFEZ_SESSION_SECRET"
      ? " (the EXISTING production value — never a new one)"
      : name === "DATABASE_URL"
        ? " (production Neon, project misty-rain-95375143)"
        : "";
  const v = await promptHidden(`${name}${note}${had}: `);
  if (v) secrets[name] = v;
  if (!secrets[name]) fail(`${name} is required.`);
}

if (!/^postgres(ql)?:\/\//.test(secrets.DATABASE_URL)) fail("DATABASE_URL must be a postgres:// connection string.");
for (const k of ["NIGHTLIFEZ_AUTH_SECRET", "NIGHTLIFEZ_SESSION_SECRET"]) {
  if (Buffer.byteLength(secrets[k], "utf8") < 16) fail(`${k} is too short to be the production value.`);
}
if (Buffer.byteLength(secrets.NIGHTLIFEZ_AUTH_SECRET, "utf8") < 32) fail("NIGHTLIFEZ_AUTH_SECRET must be at least 32 bytes (the app refuses shorter).");

console.log("\nCopying non-sensitive production settings from the old host's config…");
const carried = pullCarryOver();
if (!carried) {
  console.log("  Could not read them (vercel CLI not signed in?). Enter them instead:");
}
for (const k of CARRY_OVER) {
  if (carried?.[k]) {
    secrets[k] = carried[k];
    console.log(`  ✓ ${k}`);
  } else if (!secrets[k] && REQUIRED_CARRY_OVER.includes(k)) {
    const v = await promptHidden(`  ${k}: `);
    if (!v) fail(`${k} is required.`);
    secrets[k] = v;
  } else if (!secrets[k]) {
    console.log(`  – ${k}: not available (optional), skipped`);
  }
}

if (!secrets.CRON_SECRET) {
  secrets.CRON_SECRET = randomBytes(32).toString("base64url");
  console.log("  ✓ CRON_SECRET generated (new; only authenticates this Worker's scheduler)");
}

writePrivateJson(SECRETS_FILE, secrets);
console.log(`\nSaved ${Object.keys(secrets).length} values (names only): ${Object.keys(secrets).sort().join(", ")}`);
console.log("Next: node scripts/cf-prod/verify-secrets.mjs");
