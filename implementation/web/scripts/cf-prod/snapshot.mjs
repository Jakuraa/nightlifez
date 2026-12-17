#!/usr/bin/env node
// Takes and VERIFIES a production snapshot before anything can touch the production schema.
//   node scripts/cf-prod/snapshot.mjs
//
// With a Neon API key (asked once at a hidden prompt, kept in ~/.nightlifez-prod/neon.json, 600):
//   1. Confirms the DATABASE_URL endpoint belongs to Neon project misty-rain-95375143.
//   2. Creates branch pre-cf-cutover-<UTC stamp> from the production branch (copy-on-write,
//      point-in-time copy of all data; production is untouched).
//   3. Compares row counts and newest-row times of users, bookings, payments, tickets, ... on
//      production before, on the snapshot, and on production after. All three must be equal.
// Without an API key: create the branch yourself (Neon Console → misty-rain-95375143 → Branches →
// Create branch from the production branch, "Current point in time"), then paste the branch's
// connection string at the hidden prompt; step 3 runs the same way.
// Writes ~/.nightlifez-prod/snapshot-report.json (no secrets). deploy.sh refuses to run without it.
import {
  NEON_FILE,
  NEON_PROJECT_ID,
  SNAPSHOT_REPORT,
  VERIFY_REPORT,
  dbHostInfo,
  fail,
  integritySnapshot,
  promptHidden,
  readJson,
  readOnlyClient,
  readSecrets,
  secretsFingerprint,
  writePrivateJson
} from "./common.mjs";

const API = "https://console.neon.tech/api/v2";
const s = readSecrets();
const fp = secretsFingerprint(s);
const verify = readJson(VERIFY_REPORT);
if (!verify?.ok || verify.fingerprint !== fp) fail("Run verify-secrets.mjs successfully on the current secrets first.");

const prod = dbHostInfo(s.DATABASE_URL);
const counts = async (url) => {
  const c = await readOnlyClient(url);
  try {
    const db = (await c.query("SELECT current_database() AS db")).rows[0].db;
    return { db, data: await integritySnapshot(c) };
  } finally {
    await c.close();
  }
};

let neon = readJson(NEON_FILE) || {};
if (!neon.NEON_API_KEY) {
  const k = await promptHidden("Neon API key for project misty-rain-95375143 (Enter to snapshot manually in the Console instead): ");
  if (k) {
    neon = { NEON_API_KEY: k };
    writePrivateJson(NEON_FILE, neon);
  }
}

const neonApi = async (method, path, body) => {
  const r = await fetch(`${API}${path}`, {
    method,
    headers: { Authorization: `Bearer ${neon.NEON_API_KEY}`, Accept: "application/json", "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Neon API ${method} ${path} → ${r.status} ${j?.message ?? ""}`);
  return j;
};

const before = await counts(s.DATABASE_URL);
console.log(`Production "${before.db}": ${before.data.users?.rows} users, ${before.data.bookings?.rows} bookings, ${before.data.tickets?.rows} tickets`);

const report = { at: new Date().toISOString(), fingerprint: fp, project: NEON_PROJECT_ID, database: before.db, before: before.data };
let snapshotUrl;

if (neon.NEON_API_KEY) {
  const { endpoints } = await neonApi("GET", `/projects/${NEON_PROJECT_ID}/endpoints`);
  const prodEp = endpoints.find((e) => e.id === prod.endpointId || e.host === prod.host.replace("-pooler.", "."));
  if (!prodEp) fail(`DATABASE_URL's endpoint is not in Neon project ${NEON_PROJECT_ID}. Wrong database — stopping.`);
  report.productionBranchId = prodEp.branch_id;
  console.log(`✓ DATABASE_URL is Neon project ${NEON_PROJECT_ID}, branch ${prodEp.branch_id}`);

  const name = `pre-cf-cutover-${new Date().toISOString().replace(/[-:]/g, "").slice(0, 13)}`;
  let created;
  try {
    created = await neonApi("POST", `/projects/${NEON_PROJECT_ID}/branches`, {
      branch: { parent_id: prodEp.branch_id, name },
      endpoints: [{ type: "read_only" }]
    });
  } catch {
    created = await neonApi("POST", `/projects/${NEON_PROJECT_ID}/branches`, {
      branch: { parent_id: prodEp.branch_id, name },
      endpoints: [{ type: "read_write" }]
    });
  }
  report.snapshotBranch = { id: created.branch.id, name, parentLsn: created.branch.parent_lsn ?? null };
  console.log(`✓ Created snapshot branch ${name} (${created.branch.id})`);
  for (const op of created.operations ?? []) {
    for (let i = 0; i < 60; i++) {
      const { operation } = await neonApi("GET", `/projects/${NEON_PROJECT_ID}/operations/${op.id}`);
      if (operation.status === "finished") break;
      if (operation.status === "failed" || operation.status === "error") fail(`Neon operation ${op.action} failed`);
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
  const q = new URLSearchParams({ branch_id: created.branch.id, database_name: prod.database, role_name: prod.user, pooled: "false" });
  snapshotUrl = (await neonApi("GET", `/projects/${NEON_PROJECT_ID}/connection_uri?${q}`)).uri;
} else {
  console.log("\nCreate the snapshot in the Neon Console now (project misty-rain-95375143 → Branches → Create branch,");
  console.log("parent = the production branch, Current point in time, name pre-cf-cutover-<date>), then:");
  snapshotUrl = await promptHidden("Snapshot branch connection string: ");
  const branchName = await promptHidden("Snapshot branch name (shown in the report): ");
  report.snapshotBranch = { id: null, name: branchName, manual: true };
  if (dbHostInfo(snapshotUrl).host === prod.host) fail("That is the production endpoint, not the snapshot branch.");
}

const snap = await counts(snapshotUrl);
const after = await counts(s.DATABASE_URL);
report.snapshot = snap.data;
report.after = after.data;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
report.ok = same(before.data, snap.data) && same(before.data, after.data);

console.log("\nTable                       production  snapshot");
for (const t of Object.keys(before.data)) {
  const p = before.data[t];
  const n = snap.data[t];
  console.log(`${t.padEnd(28)}${String(p?.rows ?? "—").padStart(10)}  ${String(n?.rows ?? "—").padStart(8)}${same(p, n) ? "" : "  ✘ differs"}`);
}
writePrivateJson(SNAPSHOT_REPORT, report);
if (!report.ok) fail("Snapshot does not match production (or production changed meanwhile). Re-run; do not deploy.");
console.log(`\n✓ Snapshot verified complete: ${report.snapshotBranch.name}. Report: ${SNAPSHOT_REPORT}`);
console.log("Restore, if ever needed: Neon Console → Branches → production branch → Restore → from this branch.");
console.log("Next: node scripts/cf-prod/hyperdrive.mjs");
