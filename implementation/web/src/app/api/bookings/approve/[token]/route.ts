import { NextResponse } from "next/server";
import {
  completeApprovedBookingPayment,
  DemoAutoApproveDisabledError,
  getApprovalBookingByToken,
  isDemoAutoApproveEnabled
} from "@/lib/sellerGuestService";

const NO_STORE = { "Cache-Control": "no-store" };

export async function GET(
  _request: Request,
  context: { params: Promise<{ token: string }> }
) {
  const { token } = await context.params;
  const booking = await getApprovalBookingByToken(token);
  if (!booking) {
    return NextResponse.json({ error: "Approval payment link not found." }, { status: 404, headers: NO_STORE });
  }
  // Tells the page whether the demo-sandbox payment button may be shown at all.
  return NextResponse.json({ booking, demoPaymentEnabled: isDemoAutoApproveEnabled() }, { headers: NO_STORE });
}

/**
 * Demo-sandbox "Complete Demo Payment" for an organiser-approved request. Fails closed:
 * 403 with no booking state change unless DEMO_AUTO_APPROVE=true, NIGHTLIFEZ_DEMO_MODE=true
 * and the demo database isolation check passes. Real payments are confirmed only by the
 * organiser through the payment inbox.
 */
export async function POST(
  _request: Request,
  context: { params: Promise<{ token: string }> }
) {
  const { token } = await context.params;
  try {
    const booking = await completeApprovedBookingPayment(token);
    return NextResponse.json({ booking }, { headers: NO_STORE });
  } catch (err) {
    if (err instanceof DemoAutoApproveDisabledError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: 403, headers: NO_STORE });
    }
    const message = err instanceof Error ? err.message : "Could not complete approved payment";
    return NextResponse.json({ error: message }, { status: 400, headers: NO_STORE });
  }
}
