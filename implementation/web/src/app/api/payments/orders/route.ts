import { NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/authStore";
import {
  confirmBookingFromVerifiedPayment,
  createServerPaymentOrder,
  getPaymentOrderInstructions
} from "@/lib/paymentOrderService";
import { listBookings } from "@/lib/repository";
import { isDemoMode, isProductionRuntime } from "@/lib/runtimeEnv";

export async function POST(request: Request) {
  const session = await getSessionFromRequest(request);
  try {
    const body = (await request.json()) as {
      action?: "CREATE_ORDER" | "SIMULATE_DEMO";
      bookingId?: string;
      simulateOutcome?: "CONFIRMED" | "FAILED";
    };

    if (!body?.bookingId) {
      return NextResponse.json({ error: "bookingId is required." }, { status: 400 });
    }
    const bookings = await listBookings({});
    const booking = bookings.find((b) => b.id === body.bookingId);
    if (!booking) {
      return NextResponse.json({ error: "Booking not found." }, { status: 404 });
    }
    if (booking.userId && session.user?.id !== booking.userId) {
      return NextResponse.json({ error: "Forbidden." }, { status: 403 });
    }

    if (body.action === "CREATE_ORDER") {
      if (booking.status !== "AWAITING_PAYMENT_VERIFICATION" && !isDemoMode()) {
        return NextResponse.json(
          { error: `Booking is in state ${booking.status}; no payment is due.` },
          { status: 409 }
        );
      }
      const organizationId = booking.organizationId ?? "org-nightlifez-originals";
      // The amount always comes from the server's booking record, never from the request body.
      const order = await createServerPaymentOrder({
        bookingId: booking.id,
        organizationId,
        referenceCode: booking.referenceCode,
        amountInr: booking.totalInr,
        preferredProvider: isDemoMode() ? "DEMO_SANDBOX" : "DIRECT_UPI"
      });
      const paymentInstructions = await getPaymentOrderInstructions(order, organizationId, booking.referenceCode);
      return NextResponse.json({ order, paymentInstructions }, { status: 201 });
    }

    if (body.action === "SIMULATE_DEMO") {
      if (isProductionRuntime() || !isDemoMode()) {
        return NextResponse.json(
          { error: "Forbidden: demo payment simulation is disabled outside isolated DEMO mode." },
          { status: 403 }
        );
      }
      if (body.simulateOutcome === "FAILED") {
        return NextResponse.json({ error: "Simulated payment declined in demo mode." }, { status: 402 });
      }
      await confirmBookingFromVerifiedPayment({
        bookingId: booking.id,
        providerPaymentId: `DEMO-PAY-${Date.now()}`,
        providerLabel: "DEMO_SANDBOX",
        verifiedBy: "demo-simulator"
      });
      const updated = (await listBookings({ eventId: booking.eventId })).find((b) => b.id === booking.id);
      return NextResponse.json({ booking: updated });
    }

    return NextResponse.json({ error: "Unsupported payment action. Direct UPI verification is required." }, { status: 400 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Payment order operation failed" },
      { status: 400 }
    );
  }
}
