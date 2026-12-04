/**
 * Preview-only UPI intent-vs-manual diagnostics: access control, Production
 * isolation, read-only guarantee and exact payload/QR round-trip.
 * No real financial transaction is ever initiated.
 */
import test from "node:test";
import assert from "node:assert/strict";
import QRCode from "qrcode";
import jsQR from "jsqr";
import { PNG } from "pngjs";
import {
  UPI_MERCHANT_ONLY_PARAMS,
  buildUpiPaymentRequest,
  parseUpiPaymentUri,
  type AppRole,
  type AuthSessionView
} from "@nightlifez/shared";
import { getMemoryStore } from "../src/lib/memoryStore.ts";
import { upsertOrganiserPaymentProfile } from "../src/lib/organiserPaymentService.ts";
import {
  UpiDiagnosticsError,
  generateUpiDiagnostics,
  isUpiDiagnosticsAvailable,
  listUpiDiagnosticsOrganisations
} from "../src/lib/upiDiagnosticsService.ts";

const ORG = "org-nightlifez-originals";
const OTHER_ORG = "org-diag-other";
// Synthetic beneficiary: never a production VPA.
const VPA = "diag.beneficiary@okaxis";
const PAYEE = "Diag Beneficiary";
const OWNER = { id: "usr_diag_owner", email: "owner.diag@nightlifez.test", role: "organiser_owner" };

function session(role: AppRole | null, organizationId: string | null = ORG, status: "ACTIVE" | "SUSPENDED" = "ACTIVE"): AuthSessionView {
  if (!role) return { user: null, assignments: [], roles: [] };
  return {
    user: {
      id: `usr_${role}`,
      email: `${role}@nightlifez.test`,
      fullName: role,
      phone: null,
      preferredCitySlug: "bengaluru",
      favoriteCategories: [],
      status,
      createdAt: new Date(0).toISOString()
    },
    assignments: [
      {
        id: `ra_${role}`,
        userId: `usr_${role}`,
        role,
        organizationId,
        venueSlug: null,
        eventId: null,
        grantedBy: null,
        createdAt: new Date(0).toISOString()
      }
    ],
    roles: [role]
  };
}

async function withEnv<T>(env: Record<string, string | undefined>, fn: () => Promise<T>): Promise<T> {
  const prev: Record<string, string | undefined> = {};
  for (const k of Object.keys(env)) {
    prev[k] = process.env[k];
    if (env[k] === undefined) delete process.env[k];
    else process.env[k] = env[k];
  }
  try {
    return await fn();
  } finally {
    for (const k of Object.keys(prev)) {
      if (prev[k] === undefined) delete process.env[k];
      else process.env[k] = prev[k];
    }
  }
}

const PREVIEW = { VERCEL_ENV: "preview", NIGHTLIFEZ_DEMO_MODE: undefined };
const PRODUCTION = { VERCEL_ENV: "production", NIGHTLIFEZ_DEMO_MODE: undefined };

async function expectStatus(promise: Promise<unknown>, status: number) {
  await assert.rejects(promise, (err: unknown) => err instanceof UpiDiagnosticsError && err.status === status);
}

async function decodeQr(payload: string): Promise<string> {
  const dataUrl = await QRCode.toDataURL(payload, { width: 224, margin: 2, errorCorrectionLevel: "M" });
  const png = PNG.sync.read(Buffer.from(dataUrl.replace(/^data:image\/png;base64,/, ""), "base64"));
  const decoded = jsQR(new Uint8ClampedArray(png.data), png.width, png.height);
  assert.ok(decoded, "QR must decode");
  return decoded.data;
}

test.before(async () => {
  await upsertOrganiserPaymentProfile(ORG, { upiEnabled: true, upiId: VPA, payeeDisplayName: PAYEE }, OWNER);
});

test("Production: diagnostics do not exist (404) even for a platform super admin", async () => {
  await withEnv(PRODUCTION, async () => {
    assert.equal(isUpiDiagnosticsAvailable(), false);
    await expectStatus(generateUpiDiagnostics(session("platform_super_admin", null), { organizationId: ORG, amountInr: 10 }), 404);
    await expectStatus(listUpiDiagnosticsOrganisations(session("platform_super_admin", null)), 404);
  });
});

test("Preview: unauthenticated 401, suspended 403", async () => {
  await withEnv(PREVIEW, async () => {
    assert.equal(isUpiDiagnosticsAvailable(), true);
    await expectStatus(generateUpiDiagnostics(session(null), { organizationId: ORG, amountInr: 10 }), 401);
    await expectStatus(
      generateUpiDiagnostics(session("organiser_owner", ORG, "SUSPENDED"), { organizationId: ORG, amountInr: 10 }),
      403
    );
  });
});

test("Preview: only owner/admin of the organisation (or super admin) may run diagnostics", async () => {
  await withEnv(PREVIEW, async () => {
    for (const role of ["attendee", "support_agent", "platform_operations", "finance_ops", "event_manager"] as AppRole[]) {
      await expectStatus(generateUpiDiagnostics(session(role), { organizationId: ORG, amountInr: 10 }), 403);
    }
    await expectStatus(
      generateUpiDiagnostics(session("organiser_owner", OTHER_ORG), { organizationId: ORG, amountInr: 10 }),
      403
    );
    for (const s of [session("organiser_owner"), session("organiser_admin"), session("platform_super_admin", null)]) {
      const res = await generateUpiDiagnostics(s, { organizationId: ORG, amountInr: 10 });
      assert.equal(res.report.variants.length, 3);
    }
  });
});

test("Preview: organisation list is scoped and masks the VPA", async () => {
  await withEnv(PREVIEW, async () => {
    const { organisations, environment } = await listUpiDiagnosticsOrganisations(session("organiser_owner"));
    assert.equal(environment, "preview");
    assert.deepEqual(organisations.map((o) => o.id), [ORG]);
    assert.equal(organisations[0].maskedVpa, "di•••y@okaxis");
    assert.ok(!JSON.stringify(organisations).includes(VPA), "full VPA must not be listed");
    await expectStatus(listUpiDiagnosticsOrganisations(session("support_agent")), 403);
  });
});

test("uses the saved beneficiary, same amount in A/B/C, and C equals the production builder", async () => {
  await withEnv(PREVIEW, async () => {
    const res = await generateUpiDiagnostics(session("organiser_owner"), { organizationId: ORG, amountInr: 349.5 });
    assert.equal(res.beneficiarySource, "ORGANISER_PROFILE");
    assert.match(res.report.referenceCode, /^DIAG-[0-9A-F]{8}$/);
    const [a, b, c] = res.report.variants;
    for (const v of [a, b, c]) {
      const d = parseUpiPaymentUri(v.uri);
      assert.equal(d.pa, VPA);
      assert.equal(d.pn, PAYEE);
      assert.equal(d.am, "349.50");
      assert.equal(d.cu, "INR");
      for (const forbidden of UPI_MERCHANT_ONLY_PARAMS) assert.ok(!(forbidden in d), `${v.id} has ${forbidden}`);
      assert.equal(await decodeQr(v.qrPayload), v.uri, `${v.id} QR round-trip`);
    }
    assert.deepEqual(Object.keys(parseUpiPaymentUri(a.uri)), ["pa", "pn", "am", "cu"]);
    assert.deepEqual(Object.keys(parseUpiPaymentUri(b.uri)), ["pa", "pn", "am", "cu", "tn"]);
    const prod = buildUpiPaymentRequest({ upiId: VPA, payeeName: PAYEE, amountInr: 349.5, referenceCode: res.report.referenceCode });
    assert.equal(c.uri, prod.uri);
  });
});

test("manual beneficiary override is honoured and validated", async () => {
  await withEnv(PREVIEW, async () => {
    const res = await generateUpiDiagnostics(session("organiser_owner"), {
      organizationId: ORG,
      amountInr: 10,
      upiId: "override.vpa@ybl",
      payeeName: "Override Name"
    });
    assert.equal(res.beneficiarySource, "MANUAL_OVERRIDE");
    assert.equal(parseUpiPaymentUri(res.report.variants[0].uri).pa, "override.vpa@ybl");
    await expectStatus(
      generateUpiDiagnostics(session("organiser_owner"), { organizationId: ORG, amountInr: 10, upiId: "bad vpa", payeeName: "X Y" }),
      400
    );
    for (const amountInr of [0, -5, 10.001, "abc", 100_001]) {
      await expectStatus(generateUpiDiagnostics(session("organiser_owner"), { organizationId: ORG, amountInr }), 400);
    }
  });
});

test("diagnostics are read-only: no booking, order, claim, ticket, ledger or audit row is created", async () => {
  await withEnv(PREVIEW, async () => {
    const store = getMemoryStore();
    const snapshot = () =>
      JSON.stringify({
        bookings: store.bookings,
        tickets: store.tickets,
        ledger: store.ledger,
        paymentOrders: store.paymentOrders,
        tripBookings: store.tripBookings,
        memberships: store.memberships,
        auditLogs: store.auditLogs.length,
        profiles: store.organiserPaymentProfiles
      });
    const before = snapshot();
    const res = await generateUpiDiagnostics(session("organiser_owner"), { organizationId: ORG, amountInr: 10 });
    await generateUpiDiagnostics(session("platform_super_admin", null), { organizationId: ORG, amountInr: 10 });
    assert.equal(snapshot(), before);
    assert.ok(!store.bookings.some((b) => b.referenceCode === res.report.referenceCode));
    assert.ok(!store.bookings.some((b) => b.referenceCode.startsWith("DIAG-")));
  });
});
