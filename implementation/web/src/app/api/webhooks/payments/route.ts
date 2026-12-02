import { NextResponse } from "next/server";
import { processRawPaymentWebhook } from "@/lib/paymentOrderService";

export async function POST(request: Request) {
  try {
    const rawBody = await request.text();
    const sigHeader =
      request.headers.get("x-razorpay-signature") ||
      request.headers.get("x-nightlifez-signature");
    const eventIdHeader =
      request.headers.get("x-razorpay-event-id") ||
      request.headers.get("x-nightlifez-event-id");
    const provider = request.headers.get("x-razorpay-signature") ? "RAZORPAY" : "DIRECT_UPI";

    const result = await processRawPaymentWebhook({
      provider,
      rawBody,
      signatureHeader: sigHeader,
      eventIdHeader
    });
    return NextResponse.json(result, { status: 200 });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Webhook verification failed";
    const status = msg.toLowerCase().includes("signature") ? 401 : 400;
    return NextResponse.json({ error: msg }, { status });
  }
}
