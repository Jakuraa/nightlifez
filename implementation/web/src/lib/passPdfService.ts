import { findLocationBySlug, hasPermission, type AuthSessionView, type BookingRecord } from "@nightlifez/shared";
import { assertAuthorized } from "./auth.ts";
import { verifyWalletAccessToken } from "./organiserPaymentService.ts";
import { renderPassPdf, type PassPdfModel, type PassPdfTicket } from "./pdf/passDocument.ts";
import { getEventDetail, listBookings } from "./repository.ts";
import { isDemoMode } from "./runtimeEnv.ts";

/**
 * PDF passes are rendered on demand from the existing booking and ticket rows
 * and never stored. A pass exists only for a booking whose payment the
 * organiser verified (CONFIRMED) and only for tickets that can still be
 * presented at the door (VALID, or USED as a checked-in keepsake).
 */

export function isPassPdfEnabled(): boolean {
  return process.env.PASS_PDF_ENABLED?.trim().toLowerCase() === "true";
}

/** Bookings that can never carry a valid pass again. */
const TERMINAL_STATUSES = new Set<BookingRecord["status"]>([
  "CANCELLED",
  "REFUND_PENDING",
  "REFUNDED",
  "REJECTED",
  "EXPIRED"
]);

export type PassPrintability = "PRINTABLE" | "NOT_READY" | "GONE";

export function passPrintability(booking: BookingRecord): PassPrintability {
  if (TERMINAL_STATUSES.has(booking.status)) return "GONE";
  if (booking.paymentStatus === "REFUNDED" || booking.paymentStatus === "REFUND_PENDING") return "GONE";
  if (booking.status !== "CONFIRMED" && booking.status !== "CONFIRMED_DEMO") return "NOT_READY";
  return printableTickets(booking).length > 0 ? "PRINTABLE" : "GONE";
}

function printableTickets(booking: BookingRecord): PassPdfTicket[] {
  return (booking.tickets ?? [])
    .filter((t) => t.status === "VALID" || t.status === "USED")
    .map((t) => ({
      ticketCode: t.ticketCode,
      qrToken: t.qrToken,
      tierName: t.tierName,
      holderName: t.holderName,
      seatLabel: t.seatLabel,
      status: t.status === "USED" ? "USED" : "VALID",
      checkedInAt: t.checkedInAt
    }));
}

export async function loadBookingForPasses(bookingId: string): Promise<BookingRecord | null> {
  if (!/^[A-Za-z0-9_-]{3,80}$/.test(bookingId)) return null;
  const [booking] = await listBookings({ id: bookingId });
  return booking ?? null;
}

export async function buildPassPdfModel(booking: BookingRecord): Promise<PassPdfModel> {
  const detail = await getEventDetail(booking.eventSlug, { includeNonPublished: true }).catch(() => null);
  const citySlug = detail?.event.citySlug ?? detail?.venue?.citySlug ?? null;
  return {
    bookingReference: booking.referenceCode,
    eventTitle: detail?.event.title ?? booking.eventTitle,
    venueName: detail?.venue?.name ?? detail?.event.venueName ?? booking.venueName,
    cityName: citySlug ? findLocationBySlug(citySlug)?.name ?? null : null,
    startsAt: detail?.event.startsAt ?? null,
    dateLabel: booking.dateLabel,
    demo: isDemoMode() || booking.status === "CONFIRMED_DEMO" || booking.paymentMode === "DEMO_NO_CHARGE",
    tickets: printableTickets(booking)
  };
}

export type PassAccess =
  | { allowed: true; via: "OWNER" | "WALLET" | "ORGANISER" | "SUPPORT"; actorKey: string; actorUserId: string | null }
  | { allowed: false };

/**
 * Who may download a booking's passes: its signed-in owner, a visitor holding
 * the booking's signed wallet cookie, an organiser who can read that
 * organisation's bookings, or platform support. Callers answer 404 otherwise,
 * so booking IDs cannot be probed.
 */
export function resolvePassAccess(
  session: AuthSessionView,
  walletToken: string | undefined,
  booking: BookingRecord
): PassAccess {
  const user = session.user;
  if (user && user.status !== "SUSPENDED") {
    if (booking.userId && booking.userId === user.id) {
      return { allowed: true, via: "OWNER", actorKey: `user:${user.id}`, actorUserId: user.id };
    }
    if (
      booking.organizationId &&
      assertAuthorized(session, "org:bookings:read", { organizationId: booking.organizationId }).ok
    ) {
      return { allowed: true, via: "ORGANISER", actorKey: `user:${user.id}`, actorUserId: user.id };
    }
    if (hasPermission(session.assignments, "platform:bookings:support")) {
      return { allowed: true, via: "SUPPORT", actorKey: `user:${user.id}`, actorUserId: user.id };
    }
  }
  if (walletToken) {
    const wallet = verifyWalletAccessToken(walletToken);
    if (wallet && wallet.bookingId === booking.id && wallet.referenceCode === booking.referenceCode) {
      return { allowed: true, via: "WALLET", actorKey: `wallet:${booking.id}`, actorUserId: null };
    }
  }
  return { allowed: false };
}

/**
 * Server-side render for fulfilment (WhatsApp delivery). No caller identity:
 * only call it from code paths that already established the booking is the
 * recipient's, e.g. right after verified payment.
 */
export async function renderBookingPassesPdf(
  bookingId: string
): Promise<{ ok: true; bytes: Uint8Array; booking: BookingRecord } | { ok: false; reason: PassPrintability | "NOT_FOUND" }> {
  const booking = await loadBookingForPasses(bookingId);
  if (!booking) return { ok: false, reason: "NOT_FOUND" };
  const printability = passPrintability(booking);
  if (printability !== "PRINTABLE") return { ok: false, reason: printability };
  const bytes = await renderPassPdf(await buildPassPdfModel(booking));
  return { ok: true, bytes, booking };
}

export function passPdfFileName(booking: Pick<BookingRecord, "referenceCode">): string {
  const ref = booking.referenceCode.replace(/[^A-Za-z0-9-]/g, "").slice(0, 40) || "booking";
  return `nightlifez-pass-${ref}.pdf`;
}
