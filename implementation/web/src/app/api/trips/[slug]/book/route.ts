import { NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/authStore";
import { createTripBookingRequest, submitTripAdvanceUpiClaim } from "@/lib/communityModulesService";
import { checkSharedRateLimit, getTrustedClientIp } from "@/lib/rateLimit";
import { evaluateOrgP2mIntentCheckout } from "@/lib/upiP2mIntentService";

const NO_STORE = { "Cache-Control": "no-store" };

export async function POST(
  request: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await context.params;
    const body = await request.json();
    const result = await createTripBookingRequest({
      tripSlug: slug,
      travellerName: String(body?.travellerName ?? ""),
      travellerEmail: String(body?.travellerEmail ?? ""),
      travellerPhone: String(body?.travellerPhone ?? ""),
      pickupPointId: String(body?.pickupPointId ?? ""),
      seats: Number(body?.seats ?? 1)
    });
    const session = await getSessionFromRequest(request);
    const p2mIntent = await evaluateOrgP2mIntentCheckout({
      organizationId: result.booking.organizationId,
      amountInr: result.booking.advanceInr,
      referenceCode: result.booking.referenceCode,
      payable: result.booking.advanceInr > 0 && result.booking.paymentStatus === "PENDING",
      bookingCategory: "TRIP_ADVANCE",
      userAgent: request.headers.get("user-agent"),
      viewerUserId: session.user?.id ?? null
    });
    return NextResponse.json({ ...result, p2mIntent }, { status: 201, headers: NO_STORE });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not submit trip request" },
      { status: 400 }
    );
  }
}

export async function PATCH(request: Request) {
  try {
    const body = await request.json();
    const referenceCode = String(body?.referenceCode ?? "");
    const ip = getTrustedClientIp(request);
    const allowed = await checkSharedRateLimit(`trip-claim:${ip}:${referenceCode.toUpperCase()}`, 10, 60_000);
    if (!allowed) {
      return NextResponse.json(
        { error: "Too many payment claim attempts. Please wait a minute." },
        { status: 429, headers: NO_STORE }
      );
    }
    // Ownership: the claim token issued at booking time, or the traveller's phone number.
    const booking = await submitTripAdvanceUpiClaim(referenceCode, String(body?.upiTxRef ?? ""), {
      claimToken: typeof body?.claimToken === "string" ? body.claimToken : null,
      travellerPhone: typeof body?.travellerPhone === "string" ? body.travellerPhone : null
    });
    return NextResponse.json({ booking }, { headers: NO_STORE });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Could not submit UPI claim";
    return NextResponse.json(
      { error: message },
      { status: message.startsWith("Forbidden") ? 403 : /not found/i.test(message) ? 404 : 400, headers: NO_STORE }
    );
  }
}
