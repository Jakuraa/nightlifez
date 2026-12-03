import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/authStore";
import { confirmBookingFromVerifiedPayment, createServerPaymentOrder } from "@/lib/paymentOrderService";
import { listBookings } from "@/lib/repository";
import { isDemoMode, isProductionRuntime } from "@/lib/runtimeEnv";

export async function POST(request: Request) {
  const session = await getSessionFromRequest(request);
  try {
    const body = (await request.json()) as {
      action?: "CREATE_ORDER" | "VERIFY_RAZORPAY" | "SIMULATE_DEMO";
      bookingId?: string;
      razorpayOrderId?: string;
      razorpayPaymentId?: string;
      razorpaySignature?: string;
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
      const order = await createServerPaymentOrder({
        bookingId: booking.id,
        organizationId: booking.organizationId ?? "org-nightlifez-originals",
        referenceCode: booking.referenceCode,
        amountInr: booking.totalInr,
        preferredProvider: isDemoMode() ? "DEMO_SANDBOX" : "DIRECT_UPI"
      });
      return NextResponse.json({ order }, { status: 201 });
    }

    if (body.action === "VERIFY_RAZORPAY") {
      const secret = process.env.RAZORPAY_KEY_SECRET?.trim();
      if (!secret || !body.razorpayOrderId || !body.razorpayPaymentId || !body.razorpaySignature) {
        return NextResponse.json({ error: "Invalid Razorpay signature parameters." }, { status: 400 });
      }
      const expected = crypto
        .createHmac("sha256", secret)
        .update(`${body.razorpayOrderId}|${body.razorpayPaymentId}`)
        .digest("hex");
      const a = Buffer.from(body.razorpaySignature, "utf8");
      const b = Buffer.from(expected, "utf8");
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        return NextResponse.json({ error: "Invalid payment signature." }, { status: 401 });
      }
      await confirmBookingFromVerifiedPayment({
        bookingId: booking.id,
        providerPaymentId: body.razorpayPaymentId,
        providerLabel: "RAZORPAY",
        verifiedBy: "razorpay-signature"
      });
      const updated = (await listBookings({ eventId: booking.eventId })).find((b) => b.id === booking.id);
      return NextResponse.json({ booking: updated });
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

    return NextResponse.json({ error: "Unsupported payment action." }, { status: 400 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Payment order operation failed" },
      { status: 400 }
    );
  }
}
