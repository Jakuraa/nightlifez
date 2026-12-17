#!/usr/bin/env node
// Proves the collected secrets are the real production values, without printing any of them.
//   node scripts/cf-prod/verify-secrets.mjs [--accept-mixed-qr]
//
// 1. DATABASE_URL: connects in a READ ONLY transaction; refuses nightlifez_preview / test names,
//    non-Neon hosts, and an empty database; records row counts (identity + integrity baseline).
// 2. NIGHTLIFEZ_SESSION_SECRET: re-signs every stored ticket QR token (NLZ1.<t>.<e>.<c>.<sig>)
//    and compares. All must match: a different secret would invalidate tickets already sold.
// 3. NIGHTLIFEZ_AUTH_SECRET: finds wallet-access links in stored messages and checks their HMAC.
//    If none are stored it says so (UNVERIFIABLE) instead of claiming a match.
// 4. WHATSAPP_ACCESS_TOKEN: reads the production phone number from the Graph API.
// 5. WHATSAPP_APP_SECRET: requests an app access token for the NIGHTLIFEZ app (proves the pair).
// 6. WHATSAPP_WEBHOOK_VERIFY_TOKEN: Meta cannot report it; checked for presence only.
// Writes ~/.nightlifez-prod/verify-report.json (no secrets).
import { createHmac, timingSafeEqual } from "node:crypto";
import {
  EXPECTED_PHONE_NUMBER_ID,
  META_APP_ID,
  VERIFY_REPORT,
  dbHostInfo,
  integritySnapshot,
  readOnlyClient,
  readSecrets,
  redactor,
  secretsFingerprint,
  writePrivateJson
} from "./common.mjs";

const acceptMixed = process.argv.includes("--accept-mixed-qr");
const s = readSecrets();
const redact = redactor(s);
const checks = [];
const report = { at: new Date().toISOString(), fingerprint: secretsFingerprint(s), checks };

function record(name, status, detail) {
  checks.push({ name, status, detail });
  const icon = status === "PASS" ? "✓" : status === "WARN" || status === "UNVERIFIABLE" ? "!" : "✘";
  console.log(`${icon} ${name}: ${status}${detail ? ` — ${redact(detail)}` : ""}`);
}

const eqHex = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

// 1–3: database, then the two signing secrets against stored production data.
let client;
try {
  const info = dbHostInfo(s.DATABASE_URL);
  client = await readOnlyClient(s.DATABASE_URL);
  const id = (await client.query("SELECT current_database() AS db, current_user AS usr, split_part(version(), ' ', 2) AS ver")).rows[0];
  report.database = { name: id.db, host: info.host.replace(/^[^.]+/, "<endpoint>"), endpointId: info.endpointId, pgVersion: id.ver };
  const badName = /preview|test|staging|qa/i.test(id.db);
  if (badName) record("DATABASE_URL identity", "FAIL", `database is "${id.db}" — not production`);
  else if (!/\.neon\.tech$/.test(info.host)) record("DATABASE_URL identity", "FAIL", "host is not a Neon endpoint");
  else {
    const counts = await integritySnapshot(client);
    report.integrity = counts;
    const bookings = counts.bookings?.rows ?? 0;
    const users = counts.users?.rows ?? 0;
    if (!bookings || !users) record("DATABASE_URL identity", "FAIL", `database "${id.db}" has ${users} users / ${bookings} bookings — not the live production data`);
    else record("DATABASE_URL identity", "PASS", `database "${id.db}" on Neon endpoint ${info.endpointId}; ${users} users, ${bookings} bookings, ${counts.tickets?.rows ?? 0} tickets`);
    const mig = await client.query("SELECT version, applied_at::text FROM schema_migrations ORDER BY applied_at DESC LIMIT 1").catch(() => ({ rows: [] }));
    report.latestSchemaMigration = mig.rows[0] ?? null;
  }

  // Session secret ↔ stored QR tokens.
  const qr = await client.query("SELECT qr_token FROM tickets WHERE qr_token LIKE 'NLZ1.%'");
  let ok = 0;
  let bad = 0;
  for (const { qr_token } of qr.rows) {
    const p = qr_token.split(".");
    if (p.length !== 5) {
      bad++;
      continue;
    }
    const sig = createHmac("sha256", s.NIGHTLIFEZ_SESSION_SECRET).update(`${p[1]}.${p[2]}.${p[3]}`).digest("hex").slice(0, 24);
    if (eqHex(sig, p[4])) ok++;
    else bad++;
  }
  report.qrCheck = { matched: ok, mismatched: bad };
  if (ok === 0 && bad === 0) record("NIGHTLIFEZ_SESSION_SECRET", "UNVERIFIABLE", "no stored QR tokens to check against");
  else if (bad === 0) record("NIGHTLIFEZ_SESSION_SECRET", "PASS", `re-signed all ${ok} stored ticket QR tokens: every one matches`);
  else if (ok > 0 && acceptMixed) record("NIGHTLIFEZ_SESSION_SECRET", "WARN", `${ok} match, ${bad} do not (accepted with --accept-mixed-qr)`);
  else record("NIGHTLIFEZ_SESSION_SECRET", "FAIL", `${ok} of ${ok + bad} stored QR tokens match — this is not the production value; existing tickets would fail at the door`);

  // Auth secret ↔ stored wallet-access links.
  const texts = await client.query(`
    SELECT rendered_body AS t FROM communication_outbox
    UNION ALL SELECT variables_json::text FROM communication_outbox
    UNION ALL SELECT body FROM notifications`).catch(() => ({ rows: [] }));
  let wOk = 0;
  let wBad = 0;
  const seen = new Set();
  for (const { t } of texts.rows) {
    for (const m of String(t ?? "").matchAll(/([A-Za-z0-9_-]{20,})\.([0-9a-f]{64})/g)) {
      if (seen.has(m[0])) continue;
      seen.add(m[0]);
      let payload;
      try {
        payload = JSON.parse(Buffer.from(m[1], "base64url").toString("utf8"));
      } catch {
        continue;
      }
      if (payload?.p !== "wallet-access") continue;
      const sig = createHmac("sha256", s.NIGHTLIFEZ_AUTH_SECRET).update(`wallet-access:${m[1]}`).digest("hex");
      if (eqHex(sig, m[2])) wOk++;
      else wBad++;
    }
  }
  report.walletCheck = { matched: wOk, mismatched: wBad };
  if (wOk === 0 && wBad === 0)
    record("NIGHTLIFEZ_AUTH_SECRET", "UNVERIFIABLE", "no stored wallet links to check against; correctness rests on the value's source (length ok)");
  else if (wBad === 0) record("NIGHTLIFEZ_AUTH_SECRET", "PASS", `verified ${wOk} stored wallet link signature(s)`);
  else record("NIGHTLIFEZ_AUTH_SECRET", "FAIL", `${wOk} of ${wOk + wBad} stored wallet links match — not the production value`);
} catch (err) {
  record("DATABASE_URL identity", "FAIL", `could not connect/read: ${err?.message ?? err}`);
} finally {
  await client?.close?.().catch(() => {});
}

// 4. Access token → production phone number.
try {
  const ver = s.WHATSAPP_API_VERSION || "v23.0";
  const r = await fetch(`https://graph.facebook.com/${ver}/${s.WHATSAPP_PHONE_NUMBER_ID}?fields=id,display_phone_number,verified_name,quality_rating`, {
    headers: { Authorization: `Bearer ${s.WHATSAPP_ACCESS_TOKEN}` }
  });
  const j = await r.json().catch(() => ({}));
  if (s.WHATSAPP_PHONE_NUMBER_ID !== EXPECTED_PHONE_NUMBER_ID)
    record("WHATSAPP_PHONE_NUMBER_ID", "FAIL", "is not the production NIGHTLIFEZ number");
  else if (r.ok && j.id === EXPECTED_PHONE_NUMBER_ID)
    record("WHATSAPP_ACCESS_TOKEN", "PASS", `reads ${j.display_phone_number} (${j.verified_name}), quality ${j.quality_rating ?? "n/a"}`);
  else record("WHATSAPP_ACCESS_TOKEN", "FAIL", `Graph API ${r.status}: ${j?.error?.message ?? "no access to the production number"}`);
} catch (err) {
  record("WHATSAPP_ACCESS_TOKEN", "FAIL", String(err?.message ?? err));
}

// 5. App secret → app access token for the NIGHTLIFEZ app.
try {
  const body = new URLSearchParams({ client_id: META_APP_ID, client_secret: s.WHATSAPP_APP_SECRET, grant_type: "client_credentials" });
  const r = await fetch("https://graph.facebook.com/oauth/access_token", { method: "POST", body });
  const j = await r.json().catch(() => ({}));
  if (r.ok && j.access_token) record("WHATSAPP_APP_SECRET", "PASS", `valid for Meta app ${META_APP_ID}`);
  else record("WHATSAPP_APP_SECRET", "FAIL", `Meta rejected it for app ${META_APP_ID} (${r.status})`);
} catch (err) {
  record("WHATSAPP_APP_SECRET", "FAIL", String(err?.message ?? err));
}

// 6. Verify token: presence only.
record(
  "WHATSAPP_WEBHOOK_VERIFY_TOKEN",
  s.WHATSAPP_WEBHOOK_VERIFY_TOKEN?.length >= 8 ? "PASS" : "FAIL",
  "presence/length only — Meta does not expose it; it is used only if the callback is re-verified"
);
record("CRON_SECRET", s.CRON_SECRET?.length >= 32 ? "PASS" : "FAIL", "present");

report.ok = checks.every((c) => c.status !== "FAIL");
writePrivateJson(VERIFY_REPORT, report);
console.log(`\n${report.ok ? "✓ Secrets verified" : "✘ Secrets NOT verified — fix the FAIL lines and re-run"}. Report: ${VERIFY_REPORT}`);
if (report.ok) console.log("Next: node scripts/cf-prod/snapshot.mjs");
process.exit(report.ok ? 0 : 1);
