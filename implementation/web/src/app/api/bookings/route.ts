import { NextResponse } from "next/server";
import { hasPermission } from "@nightlifez/shared";
import { getSessionFromRequest } from "@/lib/authStore";
import { recordOpsEvent } from "@/lib/opsService";
import {
  buildOrgDirectUpiInstructions,
  createUpiClaimToken,
  createWalletAccessToken,
  verifyWalletAccessToken
} from "@/lib/organiserPaymentService";
import { checkSharedRateLimit, getTrustedClientIp } from "@/lib/rateLimit";
import { presentLapsedHold } from "@/lib/holdExpiry";
import { createDemoBooking, listBookings } from "@/lib/repository";
import { isMarketplaceMode } from "@/lib/marketplace/config";
import { isProductionRuntime } from "@/lib/runtimeEnv";

const WALLET_COOKIE_NAME = "nlz_wallet";

const SECURITY_HEADERS = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer"
};

function readCookieValue(request: Request, name: string): string | undefined {
  const raw = request.headers.get("cookie");
  if (!raw) return undefined;
  for (const part of raw.split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k === name) return decodeURIComponent(rest.join("="));
  }
  return undefined;
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const email = searchParams.get("email") ?? undefined;
  const walletToken = readCookieValue(request, WALLET_COOKIE_NAME);
  const session = await getSessionFromRequest(request);

  // Read-only: no expiry sweep here (cron + reservations sweep); lapsed unpaid holds are
  // presented as expired instead.
  if (session.user) {
    if (email && hasPermission(session.assignments, "platform:bookings:support")) {
      const bookings = (await listBookings({ email })).map((b) => presentLapsedHold(b));
      return NextResponse.json({ bookings }, { headers: SECURITY_HEADERS });
    }
    const bookings = (await listBookings({ userId: session.user.id })).map((b) => presentLapsedHold(b));
    return NextResponse.json({ bookings }, { headers: SECURITY_HEADERS });
  }

  if (walletToken) {
    const verified = verifyWalletAccessToken(walletToken);
    if (!verified) {
      return NextResponse.json(
        { error: "Invalid or expired wallet token." },
        { status: 401, headers: SECURITY_HEADERS }
      );
    }
    // Fetch the one booking by id (was: the 100 newest bookings platform-wide, then a scan,
    // which cost a full page of rows per call and 404'd any older booking).
    const [found] = await listBookings({ id: verified.bookingId });
    const booking = found ? presentLapsedHold(found) : undefined;
    if (!booking || booking.referenceCode !== verified.referenceCode) {
      return NextResponse.json({ error: "Booking not found." }, { status: 404, headers: SECURITY_HEADERS });
    }
    return NextResponse.json({ bookings: [booking] }, { headers: SECURITY_HEADERS });
  }

  return NextResponse.json(
    { error: "Authentication or valid booking wallet token required." },
    { status: 401, headers: SECURITY_HEADERS }
  );
}

export async function POST(request: Request) {
  if (isMarketplaceMode()) return NextResponse.json({ error: "Please book from the event page. Payment is on WhatsApp." }, { status: 410, headers: SECURITY_HEADERS });
  const ip = getTrustedClientIp(request);
  const allowed = await checkSharedRateLimit(`booking:${ip}`, 25, 60_000);
  if (!allowed) {
    return NextResponse.json(
      { error: "Too many booking requests. Please wait." },
      { status: 429, headers: SECURITY_HEADERS }
    );
  }
  const session = await getSessionFromRequest(request);
  if (isProductionRuntime() && (!session.user || !session.user.phone || !session.user.phoneVerifiedAt)) {
    return NextResponse.json(
      { error: "Verify your mobile number via OTP to complete booking.", code: "PHONE_VERIFICATION_REQUIRED" },
      { status: 401, headers: SECURITY_HEADERS }
    );
  }
  try {
    const body = await request.json();
    const visitorCookie = readCookieValue(request, "nlz_ref_visitor");
    const enrichedBody = {
      ...body,
      attendeePhone: body?.attendeePhone || session.user?.phone || null,
      attendeeName: body?.attendeeName || (session.user?.fullName && session.user.fullName !== "NIGHTLIFEZ Member" ? session.user.fullName : "Verified Guest"),
      attendeeEmail: body?.attendeeEmail ?? session.user?.email ?? ""
    };
    const booking = await createDemoBooking(enrichedBody, {
      userId: session.user?.id ?? null,
      visitorToken: visitorCookie ?? null,
      clientIp: ip
    });
    const walletToken = createWalletAccessToken(booking.id, booking.referenceCode);
    const isDirectUpi = booking.paymentChannel === "ORGANISER_UPI";
    const claimToken = isDirectUpi ? createUpiClaimToken(booking.id, booking.referenceCode) : undefined;
    // Manual Direct UPI instructions are built on the server from the booking's own
    // organisation and the server-calculated total; the browser only renders them.
    const paymentInstructions =
      isDirectUpi && booking.status === "AWAITING_PAYMENT_VERIFICATION" && booking.organizationId
        ? await buildOrgDirectUpiInstructions(
            booking.organizationId,
            booking.totalInr,
            booking.referenceCode,
            booking.paymentExpiresAt ?? null
          )
        : null;
    return NextResponse.json(
      { booking, walletToken, paymentInstructions, ...(claimToken ? { claimToken } : {}) },
      { status: 201, headers: SECURITY_HEADERS }
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : "Could not create booking";
    await recordOpsEvent({
      category: "BOOKING_FAILURE",
      severity: "WARN",
      message,
      metadata: { userId: session.user?.id ?? null }
    });
    return NextResponse.json({ error: message }, { status: 400, headers: SECURITY_HEADERS });
  }
}
