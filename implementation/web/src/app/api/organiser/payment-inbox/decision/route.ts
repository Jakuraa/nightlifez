import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { PAYMENT_CLAIM_KINDS, type PaymentClaimKind } from "@nightlifez/shared";
import { assertAuthorized } from "@/lib/auth";
import { getSessionFromRequest } from "@/lib/authStore";
import { decidePaymentClaim, getPaymentClaimOrganization } from "@/lib/paymentInboxService";
import { checkSharedRateLimit } from "@/lib/rateLimit";

const NO_STORE = { "Cache-Control": "no-store" };

function statusForError(message: string): number {
  if (/not found/i.test(message)) return 404;
  if (message.startsWith("Forbidden")) return 403;
  if (/duplicate utr|mismatch|changed|cannot be|state|already|concurrently|use revoke/i.test(message)) return 409;
  return 400;
}

/**
 * POST /api/organiser/payment-inbox/decision
 * Body: { kind, id, decision: "APPROVE", bankCreditConfirmed: true, expectedAmountInr,
 *         expectedReferenceCode, expectedUtr?, organiserUtr? }
 *    or { kind, id, decision: "REJECT", reason, expectedReferenceCode }
 *
 * The organisation is resolved from the record itself, never from the request, and
 * `org:payments:manage` is required for that organisation.
 */
export async function POST(request: Request) {
  const session = await getSessionFromRequest(request);
  if (!session.user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401, headers: NO_STORE });
  }
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400, headers: NO_STORE });
  }
  const kind = String(body?.kind ?? "") as PaymentClaimKind;
  const id = String(body?.id ?? "").trim();
  if (!(PAYMENT_CLAIM_KINDS as readonly string[]).includes(kind) || !id) {
    return NextResponse.json({ error: "kind and id are required." }, { status: 400, headers: NO_STORE });
  }

  const organizationId = await getPaymentClaimOrganization(kind, id);
  if (!organizationId) {
    return NextResponse.json({ error: "Payment not found." }, { status: 404, headers: NO_STORE });
  }
  const auth = assertAuthorized(session, "org:payments:manage", { organizationId });
  if (!auth.ok) return auth.response;

  const allowed = await checkSharedRateLimit(`payment-decision:${session.user.id}`, 120, 60_000);
  if (!allowed) {
    return NextResponse.json({ error: "Too many decisions. Please wait a minute." }, { status: 429, headers: NO_STORE });
  }

  try {
    const result = await decidePaymentClaim(organizationId, kind, id, body, {
      id: session.user.id,
      email: session.user.email,
      role: session.roles[0] ?? "organiser_owner",
      roles: session.roles,
      roleAssignments: session.assignments
    });
    return NextResponse.json(result, { headers: NO_STORE });
  } catch (err) {
    if (err instanceof ZodError) {
      return NextResponse.json(
        { error: err.issues[0]?.message ?? "Invalid decision.", issues: err.issues.map((i) => i.message) },
        { status: 400, headers: NO_STORE }
      );
    }
    const message = err instanceof Error ? err.message : "Could not record the payment decision.";
    return NextResponse.json({ error: message }, { status: statusForError(message), headers: NO_STORE });
  }
}
