import { NextResponse } from "next/server";
import { hasPermission } from "@nightlifez/shared";
import { getSessionFromRequest } from "@/lib/authStore";
import { verifyWalletAccessToken } from "@/lib/organiserPaymentService";
import { createRefundRequest, listBookings, listRefundRequests } from "@/lib/repository";

function readWalletCookie(request: Request): string | undefined {
  const raw = request.headers.get("cookie");
  if (!raw) return undefined;
  for (const part of raw.split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k === "nlz_wallet") return decodeURIComponent(rest.join("="));
  }
  return undefined;
}

export async function GET(request: Request) {
  const session = await getSessionFromRequest(request);
  if (!session.user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }
  if (hasPermission(session.assignments, "platform:refunds:operate")) {
    const refunds = await listRefundRequests();
    return NextResponse.json({ refunds });
  }
  const refunds = await listRefundRequests({ userId: session.user.id });
  return NextResponse.json({ refunds });
}

export async function POST(request: Request) {
  const session = await getSessionFromRequest(request);
  try {
    const body = await request.json();
    const bookingId = typeof body?.bookingId === "string" ? body.bookingId : "";
    const booking = bookingId ? (await listBookings()).find((b) => b.id === bookingId) : undefined;
    if (!booking) {
      return NextResponse.json({ error: "Booking not found." }, { status: 404 });
    }

    const isSupport =
      Boolean(session.user) && hasPermission(session.assignments, "platform:refunds:operate");

    if (booking.userId) {
      if (!session.user) {
        return NextResponse.json({ error: "Authentication required." }, { status: 401 });
      }
      if (booking.userId !== session.user.id && !isSupport) {
        return NextResponse.json(
          { error: "You can only request a refund for your own booking." },
          { status: 403 }
        );
      }
    } else if (!isSupport) {
      const walletToken = readWalletCookie(request);
      const verifiedWallet = walletToken ? verifyWalletAccessToken(walletToken) : null;
      const isGuestOwner =
        verifiedWallet &&
        verifiedWallet.bookingId === booking.id &&
        verifiedWallet.referenceCode === booking.referenceCode;
      if (!isGuestOwner) {
        return NextResponse.json(
          { error: "Authentication or valid booking wallet session required." },
          { status: 401 }
        );
      }
    }

    const refund = await createRefundRequest(body, session.user?.id ?? null, {
      allowSupportOverride: isSupport
    });
    return NextResponse.json({ refund }, { status: 201 });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Could not submit refund request";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
