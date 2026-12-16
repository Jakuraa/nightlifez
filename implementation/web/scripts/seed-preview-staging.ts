/**
 * Seed a STAGING database for the isolated Cloudflare preview (docs/cloudflare-preview.md).
 *
 *   STAGING_DATABASE_URL=postgres://...  QA_UPI_ID=<organiser test UPI ID> \
 *   node --experimental-strip-types scripts/seed-preview-staging.ts --confirm <database name>
 *
 * Creates (idempotently): one QA organisation, one dedicated QA organiser account, organiser
 * direct UPI for that organisation, one published QA event with one inexpensive tier.
 * Synthetic QA identities from the bootstrap are suspended with no password (their default
 * password is public in this repository).
 *
 * Refuses to run unless --confirm names the connected database exactly, and refuses any
 * database holding bookings for organisations other than the QA one (i.e. real data).
 * The organiser password is generated and written to a 0600 file outside the repository;
 * it is never printed.
 */
import crypto from "node:crypto";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

const QA_ORG_ID = "org-qa-whatsapp";
const QA_USER_ID = "usr-qa-organiser";
const QA_EVENT_TITLE = "NIGHTLIFEZ WhatsApp QA Night";

function fail(message: string): never {
  console.error(`[seed-preview-staging] ${message}`);
  process.exit(1);
}

const args = process.argv.slice(2);
const confirm = args[args.indexOf("--confirm") + 1];
if (!args.includes("--confirm") || !confirm) fail("Pass --confirm <database name> (the staging database's exact name).");
const url = process.env.STAGING_DATABASE_URL?.trim();
if (!url) fail("Set STAGING_DATABASE_URL to the staging database (never production).");
for (const k of ["VERCEL_ENV", "NIGHTLIFEZ_ENV"]) {
  if (process.env[k]?.trim().toLowerCase() === "production") fail(`${k}=production: refusing.`);
}

process.env.DATABASE_URL = url;
process.env.NIGHTLIFEZ_ENV = "preview";
// Nobody knows this value; the accounts are then suspended with no password below.
process.env.NIGHTLIFEZ_SANDBOX_DEMO_PASSWORD = crypto.randomBytes(32).toString("base64url");

const { getPool } = await import("../src/lib/db.ts");
const pool = getPool();
if (!pool) fail("No database pool.");

const { rows: idRows } = await pool.query<{ name: string }>("SELECT current_database() AS name");
const dbName = idRows[0]!.name;
if (dbName !== confirm) fail(`Connected database is "${dbName}", not "${confirm}". Nothing changed.`);
const hasBookings = (await pool.query("SELECT to_regclass('public.bookings') IS NOT NULL AS present")).rows[0].present;
if (hasBookings) {
  const real = await pool.query("SELECT COUNT(*)::int AS n FROM bookings WHERE organization_id IS DISTINCT FROM $1", [QA_ORG_ID]);
  if (real.rows[0].n > 0) fail(`"${dbName}" holds ${real.rows[0].n} booking(s) outside the QA organisation: this is not a staging database. Nothing changed.`);
}

const { ensureSchemaBootstrapped } = await import("../src/lib/bootstrapDb.ts");
const { hashPassword } = await import("../src/lib/auth.ts");
const { SYNTHETIC_QA_IDENTITIES } = await import("../../shared/src/qa-directory.ts");
const { upsertOrganiserEvent } = await import("../src/lib/operationsStore.ts");
const { upsertOrganiserPaymentProfile } = await import("../src/lib/organiserPaymentService.ts");
await ensureSchemaBootstrapped(pool);

await pool.query(
  `UPDATE users SET status = 'SUSPENDED', password_hash = NULL WHERE id = ANY($1::text[])`,
  [SYNTHETIC_QA_IDENTITIES.map((u) => u.id)]
);
await pool.query("DELETE FROM sessions WHERE user_id = ANY($1::text[])", [SYNTHETIC_QA_IDENTITIES.map((u) => u.id)]);

const email = (process.env.QA_ORGANISER_EMAIL?.trim() || "qa-organiser@preview.nightlifez.test").toLowerCase();
await pool.query(
  `INSERT INTO users (id, email, full_name, preferred_city_slug, status) VALUES ($1, $2, 'QA Organiser', 'bengaluru', 'ACTIVE')
   ON CONFLICT (id) DO UPDATE SET email = EXCLUDED.email, status = 'ACTIVE'`,
  [QA_USER_ID, email]
);
await pool.query(
  `INSERT INTO organizations (id, slug, name, legal_name, contact_email, city_slug, approval_status, created_by)
   VALUES ($1, 'qa-whatsapp', 'NIGHTLIFEZ QA', 'NIGHTLIFEZ QA (staging)', $2, 'bengaluru', 'APPROVED', $3)
   ON CONFLICT (id) DO UPDATE SET approval_status = 'APPROVED', contact_email = EXCLUDED.contact_email`,
  [QA_ORG_ID, email, QA_USER_ID]
);
await pool.query(
  `INSERT INTO role_assignments (id, user_id, role, organization_id, granted_by)
   VALUES ('ra-qa-organiser-owner', $1, 'organiser_owner', $2, 'seed-preview-staging') ON CONFLICT (id) DO NOTHING`,
  [QA_USER_ID, QA_ORG_ID]
);

// A fresh password on every run; the previous one stops working.
const password = crypto.randomBytes(18).toString("base64url");
await pool.query("UPDATE users SET password_hash = $2 WHERE id = $1", [QA_USER_ID, hashPassword(password)]);
await pool.query("DELETE FROM sessions WHERE user_id = $1", [QA_USER_ID]);
const credentialsFile = process.env.QA_CREDENTIALS_FILE?.trim() || join(homedir(), ".nightlifez-preview", "qa-organiser.txt");
mkdirSync(dirname(credentialsFile), { recursive: true, mode: 0o700 });
writeFileSync(credentialsFile, `email=${email}\npassword=${password}\n`, { mode: 0o600 });
chmodSync(credentialsFile, 0o600);

const actor = { id: QA_USER_ID, email, role: "organiser_owner" };
const upiId = process.env.QA_UPI_ID?.trim();
if (upiId) {
  await upsertOrganiserPaymentProfile(
    QA_ORG_ID,
    { upiEnabled: true, upiId, payeeDisplayName: process.env.QA_PAYEE_NAME?.trim() || "NIGHTLIFEZ QA", paymentInstructions: "QA test payment only." },
    actor as never
  );
}

const existingId = (await pool.query("SELECT id FROM events WHERE organization_id = $1 AND title = $2 LIMIT 1", [QA_ORG_ID, QA_EVENT_TITLE])).rows[0]?.id as string | undefined;
const startsAt = new Date(Date.now() + 30 * 24 * 3600 * 1000);
startsAt.setUTCHours(14, 30, 0, 0);
const event: { id: string; slug: string; title: string } = existingId
  ? (await pool.query("SELECT id, slug, title FROM events WHERE id = $1", [existingId])).rows[0]
  : await upsertOrganiserEvent(
      {
        organizationId: QA_ORG_ID,
        venueSlug: "skyline-amphitheatre-bengaluru",
        title: QA_EVENT_TITLE,
        category: "music",
        citySlug: "bengaluru",
        dateLabel: startsAt.toUTCString().slice(0, 16),
        startsAt: startsAt.toISOString(),
        endsAt: new Date(startsAt.getTime() + 5 * 3600 * 1000).toISOString(),
        lifecycleStatus: "PUBLISHED",
        summary: "Staging-only event for the WhatsApp checkout phone test. Not a real event.",
        tiers: [{ sectionId: "sec-ga", name: "QA Entry", description: "Test ticket", priceInr: 10, totalQuota: 20, maxPerOrder: 2 }]
      } as never,
      actor as never
    );

console.log(
  JSON.stringify(
    {
      database: dbName,
      organizationId: QA_ORG_ID,
      organiserEmail: email,
      organiserCredentialsFile: credentialsFile,
      upi: (await pool.query("SELECT upi_enabled FROM organiser_payment_profiles WHERE organization_id = $1", [QA_ORG_ID])).rows[0]?.upi_enabled
        ? "enabled"
        : "NOT SET: re-run with QA_UPI_ID=<organiser test UPI ID>",
      event: { id: event.id, slug: event.slug, title: event.title },
      tiers: (await pool.query("SELECT id, name, price_inr AS \"priceInr\" FROM ticket_tiers WHERE event_id = $1 ORDER BY price_inr", [event.id])).rows
    },
    null,
    2
  )
);
await pool.end();
