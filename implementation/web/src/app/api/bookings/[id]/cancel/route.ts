import { NextResponse } from "next/server";
import { hasPermission } from "@nightlifez/shared";
import { getSessionFromRequest } from "@/lib/authStore";
import { verifyWalletAccessToken } from "@/lib/organiserPaymentService";
import { cancelDemoBooking, listBookings } from "@/lib/repository";

function readWalletCookie(request: Request): string | undefined {
  const raw = request.headers.get("cookie");
  if (!raw) return undefined;
  for (const part of raw.split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k === "nlz_wallet") return decodeURIComponent(rest.join("="));
  }
  return undefined;
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const session = await getSessionFromRequest(request);
    const existing = (await listBookings()).find((b) => b.id === id);
    if (!existing) {
      return NextResponse.json({ error: "Booking not found." }, { status: 404 });
    }
    const isSupport =
      Boolean(session.user) && hasPermission(session.assignments, "platform:bookings:support");
    if (existing.userId) {
      const isOwner = session.user?.id === existing.userId;
      if (!isOwner && !isSupport) {
        return NextResponse.json(
          { error: session.user ? "Forbidden: cannot cancel another user's booking." : "Authentication required." },
          { status: session.user ? 403 : 401 }
        );
      }
    } else if (!isSupport) {
      const walletToken = readWalletCookie(request);
      const verifiedWallet = walletToken ? verifyWalletAccessToken(walletToken) : null;
      const isGuestOwner =
        verifiedWallet &&
        verifiedWallet.bookingId === existing.id &&
        verifiedWallet.referenceCode === existing.referenceCode;
      if (!isGuestOwner) {
        return NextResponse.json(
          { error: "Authentication or valid booking wallet session required to cancel a guest booking." },
          { status: 401 }
        );
      }
    }

    let reason: string | undefined;
    try {
      const body = await request.json();
      if (body && typeof body.reason === "string") reason = body.reason;
    } catch {
      // Optional body
    }

    const booking = await cancelDemoBooking(id, reason);
    return NextResponse.json({ booking });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Could not cancel booking";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
