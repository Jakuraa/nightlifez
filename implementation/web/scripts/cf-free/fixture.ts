// Free-plan CPU assessment fixture. THROWAWAY LOCAL DATABASE ONLY.
//   FIXTURE_DATABASE_URL=postgres://…/nlz_cpu_* node --experimental-strip-types scripts/cf-free/fixture.ts <out.json>
// Builds real state through the app's own services: event + tier, a booking, a UTR claim, the
// organiser's bank-credit approval (tickets issued), an organiser and a platform admin with
// passwords. Then marks the production schema key as applied so a production-mode Worker skips the
// bootstrap (it would otherwise run the production cleanup on this fixture).
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";

const url = process.env.FIXTURE_DATABASE_URL ?? "";
if (!/@(127\.0\.0\.1|localhost)(:\d+)?\/nlz_cpu_/.test(url)) {
  console.error("Refusing: FIXTURE_DATABASE_URL must be a local nlz_cpu_* database.");
  process.exit(1);
}
process.env.DATABASE_URL = url;
process.env.NIGHTLIFEZ_ENV = "preview";
process.env.PASS_PDF_ENABLED = "true";
process.env.NIGHTLIFEZ_AUTH_SECRET ||= "cpu-assessment-auth-secret-32-bytes-min";
process.env.NIGHTLIFEZ_SESSION_SECRET ||= "cpu-assessment-session-secret-32-bytes";

const { ensureSchemaBootstrapped, SCHEMA_VERSION } = await import("../../src/lib/bootstrapDb.ts");
const { getPool } = await import("../../src/lib/db.ts");
const { upsertOrganiserEvent } = await import("../../src/lib/operationsStore.ts");
const { submitAttendeeUpiClaim, upsertOrganiserPaymentProfile } = await import("../../src/lib/organiserPaymentService.ts");
const { decidePaymentClaim } = await import("../../src/lib/paymentInboxService.ts");
const { createDemoBooking } = await import("../../src/lib/repository.ts");
const { hashPassword } = await import("../../src/lib/auth.ts");

const ORG_ID = "org-nightlifez-originals";
const OWNER = { id: "usr-cpu-org", email: "cpu-org@cpu.test", role: "organiser_owner" };
const pool = getPool()!;
await ensureSchemaBootstrapped(pool);

const password = randomBytes(12).toString("base64url");
const hash = hashPassword(password);
for (const [id, email, role, org] of [
  ["usr-cpu-org", "cpu-org@cpu.test", "organiser_owner", ORG_ID],
  ["usr-cpu-admin", "cpu-admin@cpu.test", "platform_super_admin", null]
] as const) {
  await pool.query(
    `INSERT INTO users (id, email, password_hash, full_name, phone, status) VALUES ($1,$2,$3,$4,$5,'ACTIVE')
     ON CONFLICT (id) DO UPDATE SET password_hash = EXCLUDED.password_hash, status = 'ACTIVE'`,
    [id, email, hash, `CPU ${role}`, id === "usr-cpu-org" ? "+919811100001" : "+919811100002"]
  );
  await pool.query(
    `INSERT INTO role_assignments (id, user_id, role, organization_id) VALUES ($1,$2,$3,$4) ON CONFLICT (id) DO NOTHING`,
    [`ra-${id}`, id, role, org]
  );
}

await upsertOrganiserPaymentProfile(
  ORG_ID,
  { upiEnabled: true, upiId: "cpu.test@okaxis", payeeDisplayName: "CPU Test", paymentInstructions: "Add ref" },
  OWNER
);
const evt = await upsertOrganiserEvent(
  {
    organizationId: ORG_ID,
    venueSlug: "skyline-amphitheatre-bengaluru",
    title: `CPU Assessment Night ${Date.now().toString(36)}`,
    category: "music",
    citySlug: "bengaluru",
    dateLabel: "Sat, 27 Nov 2027 • 8:00 PM",
    startsAt: "2027-11-27T14:30:00.000Z",
    endsAt: "2027-11-27T21:00:00.000Z",
    lifecycleStatus: "PUBLISHED",
    summary: "Free-plan CPU assessment event.",
    tiers: [{ sectionId: "sec-vip", name: "Entry", description: "General", priceInr: 10, totalQuota: 500, maxPerOrder: 4 }]
  },
  OWNER
);
const tier = evt.tiers[0]!;
const buyer = "usr-cpu-buyer";
const b = await createDemoBooking(
  {
    eventSlug: evt.slug,
    attendeeName: "CPU Buyer",
    attendeeEmail: "buyer@cpu.test",
    attendeePhone: "+919800011199",
    items: [{ tierId: tier.id, quantity: 2 }],
    paymentChannel: "ORGANISER_UPI",
    idempotencyKey: `cpu-${Date.now()}`
  },
  { userId: buyer }
);
const utr = `CPU${Date.now().toString().slice(-9)}`;
await submitAttendeeUpiClaim(b.id, { claimedPaid: true, transactionRef: utr }, buyer);
// A second booking left pending, so the payment inbox has an item to list.
const pending = await createDemoBooking(
  {
    eventSlug: evt.slug,
    attendeeName: "CPU Pending",
    attendeeEmail: "pending@cpu.test",
    attendeePhone: "+919800011198",
    items: [{ tierId: tier.id, quantity: 1 }],
    paymentChannel: "ORGANISER_UPI",
    idempotencyKey: `cpu-p-${Date.now()}`
  },
  { userId: "usr-cpu-buyer2" }
);
await submitAttendeeUpiClaim(pending.id, { claimedPaid: true, transactionRef: `${utr}9` }, "usr-cpu-buyer2");
await decidePaymentClaim(
  ORG_ID,
  "EVENT_TICKET",
  b.id,
  { decision: "APPROVE", bankCreditConfirmed: true, expectedAmountInr: b.totalInr, expectedReferenceCode: b.referenceCode, expectedUtr: utr },
  OWNER
);
const tickets = (await pool.query("SELECT qr_token FROM tickets WHERE booking_id = $1 ORDER BY id", [b.id])).rows.map((r) => r.qr_token);
await pool.query(
  "INSERT INTO schema_migrations (version, applied_at) VALUES ($1, NOW()) ON CONFLICT (version) DO NOTHING",
  [`${SCHEMA_VERSION}:prod`]
);
writeFileSync(
  process.argv[2]!,
  JSON.stringify({ orgId: ORG_ID, eventId: evt.id, eventSlug: evt.slug, bookingId: b.id, buyer, tickets, password, organiser: "cpu-org@cpu.test", admin: "cpu-admin@cpu.test" }, null, 2),
  { mode: 0o600 }
);
console.log(`fixture ready: event ${evt.slug}, booking ${b.id}, ${tickets.length} tickets issued`);
await pool.end();
