/**
 * Preview-only UPI intent-vs-manual diagnostics (owner/admin).
 *
 * Read-only by construction: this module only READS the organiser payment profile
 * and organisation list. It never creates, updates or confirms a booking, order,
 * claim, ticket, ledger row or audit entry, and generated references use the
 * `DIAG-` prefix that no booking path accepts. A payment made from a diagnostic
 * request is therefore never matched to anything and confirms nothing.
 */
import crypto from "node:crypto";
import {
  UpiPaymentRequestError,
  buildUpiDiagnosticReport,
  hasPermission,
  maskUpiVpa,
  type AuthSessionView,
  type UpiDiagnosticReport
} from "@nightlifez/shared";
import { listOrganizations } from "./operationsStore.ts";
import { getOrganiserPaymentProfile } from "./organiserPaymentService.ts";
import { getRuntimeEnvironmentLabel, isProductionRuntime } from "./runtimeEnv.ts";

export class UpiDiagnosticsError extends Error {
  readonly status: 400 | 401 | 403 | 404;
  constructor(status: 400 | 401 | 403 | 404, message: string) {
    super(message);
    this.name = "UpiDiagnosticsError";
    this.status = status;
  }
}

/** Diagnostics never exist in Production: callers respond 404, not 403. */
export function isUpiDiagnosticsAvailable(): boolean {
  return !isProductionRuntime();
}

function assertAvailable(): void {
  if (!isUpiDiagnosticsAvailable()) {
    throw new UpiDiagnosticsError(404, "Not found.");
  }
}

function assertSignedIn(session: AuthSessionView): void {
  if (!session.user) throw new UpiDiagnosticsError(401, "Authentication required.");
  if (session.user.status === "SUSPENDED") throw new UpiDiagnosticsError(403, "Account is suspended.");
}

/** Owner/admin of the organisation (organiser_owner, organiser_admin) or platform super admin. */
export function canRunUpiDiagnostics(session: AuthSessionView, organizationId: string): boolean {
  return Boolean(session.user) && hasPermission(session.assignments, "org:payments:manage", { organizationId });
}

export interface UpiDiagnosticsOrganisation {
  id: string;
  name: string;
  upiEnabled: boolean;
  maskedVpa: string | null;
  payeeDisplayName: string | null;
}

export async function listUpiDiagnosticsOrganisations(session: AuthSessionView): Promise<{
  environment: string;
  organisations: UpiDiagnosticsOrganisation[];
}> {
  assertAvailable();
  assertSignedIn(session);
  const orgs = (await listOrganizations()).filter((o) => canRunUpiDiagnostics(session, o.id));
  if (orgs.length === 0) {
    throw new UpiDiagnosticsError(403, "Forbidden: organiser owner/admin access required.");
  }
  const organisations = await Promise.all(
    orgs.map(async (o) => {
      const profile = await getOrganiserPaymentProfile(o.id);
      return {
        id: o.id,
        name: o.name,
        upiEnabled: profile.upiEnabled,
        maskedVpa: profile.upiId ? maskUpiVpa(profile.upiId) : null,
        payeeDisplayName: profile.payeeDisplayName
      };
    })
  );
  return { environment: getRuntimeEnvironmentLabel(), organisations };
}

export interface UpiDiagnosticsRequest {
  organizationId: string;
  amountInr: number;
  /** Optional override when the Preview database does not hold the real beneficiary. */
  upiId?: string | null;
  payeeName?: string | null;
}

export function createUpiDiagnosticReference(): string {
  return `DIAG-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
}

export interface UpiDiagnosticsResult {
  environment: string;
  organizationId: string;
  beneficiarySource: "ORGANISER_PROFILE" | "MANUAL_OVERRIDE";
  report: UpiDiagnosticReport;
}

export async function generateUpiDiagnostics(
  session: AuthSessionView,
  body: unknown
): Promise<UpiDiagnosticsResult> {
  assertAvailable();
  assertSignedIn(session);

  const input = (body ?? {}) as Partial<UpiDiagnosticsRequest>;
  const organizationId = typeof input.organizationId === "string" ? input.organizationId.trim() : "";
  if (!organizationId) throw new UpiDiagnosticsError(400, "organizationId is required.");
  if (!canRunUpiDiagnostics(session, organizationId)) {
    throw new UpiDiagnosticsError(403, "Forbidden: organiser owner/admin access required for this organisation.");
  }

  const amountInr = typeof input.amountInr === "number" ? input.amountInr : Number(input.amountInr);
  const overrideVpa = typeof input.upiId === "string" ? input.upiId.trim() : "";
  const overrideName = typeof input.payeeName === "string" ? input.payeeName.trim() : "";

  let upiId = overrideVpa;
  let payeeName = overrideName;
  let beneficiarySource: UpiDiagnosticsResult["beneficiarySource"] = "MANUAL_OVERRIDE";
  if (!overrideVpa || !overrideName) {
    const profile = await getOrganiserPaymentProfile(organizationId);
    upiId = overrideVpa || profile.upiId || "";
    payeeName = overrideName || profile.payeeDisplayName || "";
    beneficiarySource = overrideVpa || overrideName ? "MANUAL_OVERRIDE" : "ORGANISER_PROFILE";
  }
  if (!upiId || !payeeName) {
    throw new UpiDiagnosticsError(
      400,
      "No beneficiary UPI ID / payee name on this organisation's payment profile. Enter them manually."
    );
  }

  try {
    const report = buildUpiDiagnosticReport({
      upiId,
      payeeName,
      amountInr,
      referenceCode: createUpiDiagnosticReference()
    });
    return { environment: getRuntimeEnvironmentLabel(), organizationId, beneficiarySource, report };
  } catch (err) {
    if (err instanceof UpiPaymentRequestError) throw new UpiDiagnosticsError(400, err.message);
    throw err;
  }
}
