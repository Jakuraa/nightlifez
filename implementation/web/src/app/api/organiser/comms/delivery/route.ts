import { NextResponse } from "next/server";
import { assertAuthorized } from "@/lib/auth";
import { getSessionFromRequest } from "@/lib/authStore";
import { listDeliveryIssues, resolveUncertainDelivery } from "@/lib/outboxRecovery";
import { PASS_DELIVERY_MAX_ATTEMPTS } from "@/lib/passDeliveryService";
import { onPassDeliveryOutcome } from "@/lib/waCommerce/checkoutSync";

/** GET /api/organiser/comms/delivery?organizationId=… — WhatsApp deliveries that need attention. */
export async function GET(request: Request) {
  const session = await getSessionFromRequest(request);
  const organizationId = new URL(request.url).searchParams.get("organizationId") ?? "";
  const auth = assertAuthorized(session, "org:comms:read", { organizationId });
  if (!auth.ok) return auth.response;
  return NextResponse.json({ issues: await listDeliveryIssues(organizationId, PASS_DELIVERY_MAX_ATTEMPTS) });
}

/**
 * POST { organizationId, outboxId, resolution: "MARK_DELIVERED" | "RESEND" } — settle an UNCERTAIN
 * or exhausted delivery after checking with the recipient. Never changes a payment or a booking.
 */
export async function POST(request: Request) {
  const session = await getSessionFromRequest(request);
  try {
    const body = await request.json();
    const organizationId = typeof body?.organizationId === "string" ? body.organizationId : "";
    const auth = assertAuthorized(session, "org:comms:send", { organizationId });
    if (!auth.ok) return auth.response;
    const resolution = body?.resolution;
    if (resolution !== "MARK_DELIVERED" && resolution !== "RESEND") {
      return NextResponse.json({ error: "resolution must be MARK_DELIVERED or RESEND." }, { status: 400 });
    }
    const outboxId = typeof body?.outboxId === "string" ? body.outboxId : "";
    const resolved = await resolveUncertainDelivery(
      organizationId,
      outboxId,
      resolution,
      { id: session.user!.id, email: session.user!.email },
      PASS_DELIVERY_MAX_ATTEMPTS
    );
    if (resolution === "MARK_DELIVERED" && resolved.messageKind === "PASS_DOCUMENT" && resolved.bookingId) {
      await onPassDeliveryOutcome(resolved.bookingId, resolved.id, "SENT");
    }
    return NextResponse.json({ resolved });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Could not resolve the delivery" }, { status: 400 });
  }
}
