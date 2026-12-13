"use client";

import Link from "next/link";
import {
  formatInr,
  isBookingConfirmedStatus,
  isRealPaidBooking,
  type BookingRecord,
  type RefundRequest
} from "@nightlifez/shared";
import { CategoryTag } from "./CategoryTag";
import { TicketQRCode } from "./TicketQRCode";

interface TicketCardProps {
  booking: BookingRecord;
  linkedRefund?: RefundRequest;
  refundReason: string;
  onRefundReasonChange: (val: string) => void;
  onRequestRefund: (bookingId: string) => void;
  onCancel: (bookingId: string) => void;
  onDownloadReceipt: (booking: BookingRecord) => void;
}

export function TicketCard({
  booking: b,
  linkedRefund,
  refundReason,
  onRefundReasonChange,
  onRequestRefund,
  onCancel,
  onDownloadReceipt
}: TicketCardProps) {
  const realPaid = isRealPaidBooking(b);
  const isConfirmed = isBookingConfirmedStatus(b.status);
  const isAwaiting = b.status === "AWAITING_PAYMENT_VERIFICATION";

  const statusTone = realPaid || b.status === "CONFIRMED_DEMO"
    ? "bg-emerald-50 text-emerald-800 border-emerald-200"
    : isAwaiting
    ? "bg-amber-50 text-amber-800 border-amber-200"
    : "bg-slate-100 text-slate-700 border-slate-200";

  const badgeLabel = realPaid
    ? "Confirmed · Paid"
    : b.status === "CONFIRMED_DEMO"
    ? "Confirmed · Demo"
    : isAwaiting
    ? b.paymentSubmittedAt
      ? "Awaiting verification"
      : "Payment pending"
    : b.status.replace(/_/g, " ");

  return (
    <article
      data-testid={`booking-card-${b.referenceCode}`}
      className="rounded-2xl border border-[#e5e3f1] bg-white p-5 shadow-xs transition hover:border-[#d3cef0]"
    >
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${statusTone}`}>
              {badgeLabel}
            </span>
            <CategoryTag label={`Ref ${b.referenceCode}`} />
          </div>

          <h2 className="text-lg font-extrabold text-[#111319]">{b.eventTitle}</h2>
          <p className="text-xs text-[#555c6e]">
            {b.dateLabel} · {b.venueName}
          </p>

          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-[#555c6e]">
            <span>
              {b.items.map((it) => `${it.quantity} × ${it.tierName}`).join(", ")}
            </span>
            <span className="font-bold text-[#111319]">
              {formatInr(b.totalInr)}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 sm:justify-end">
          {isAwaiting ? (
            <Link prefetch={false}
              href={`/checkout/ticket/${encodeURIComponent(b.id)}`}
              data-testid={`booking-continue-${b.referenceCode}`}
              className="inline-flex min-h-10 items-center justify-center rounded-full bg-[#5b3df5] px-4 text-xs font-bold text-white transition hover:bg-[#4629d9]"
            >
              {b.paymentSubmittedAt ? "See payment status" : "Continue to pay"}
            </Link>
          ) : isConfirmed ? (
            <Link prefetch={false}
              href={`/checkout/ticket/${encodeURIComponent(b.id)}`}
              className="inline-flex min-h-10 items-center justify-center rounded-full bg-[#5b3df5] px-4 text-xs font-bold text-white transition hover:bg-[#4629d9]"
            >
              Open Digital Ticket
            </Link>
          ) : null}

          <button
            type="button"
            onClick={() => onDownloadReceipt(b)}
            className="inline-flex min-h-10 items-center justify-center rounded-full border border-[#e5e3f1] bg-white px-3.5 text-xs font-semibold text-[#111319] transition hover:border-[#5b3df5]"
          >
            Receipt
          </button>
          <Link
            href={`/events/${b.eventSlug}`}
            className="inline-flex min-h-10 items-center justify-center rounded-full border border-[#e5e3f1] bg-white px-3.5 text-xs font-semibold text-[#555c6e] transition hover:border-[#5b3df5] hover:text-[#111319]"
          >
            Event
          </Link>
        </div>
      </div>

      {/* QR Passes */}
      {isConfirmed && b.tickets && b.tickets.length > 0 ? (
        <div className="mt-4 grid gap-3 border-t border-[#e5e3f1] pt-4 sm:grid-cols-2 md:grid-cols-3">
          {b.tickets.map((t) => (
            <div
              key={t.id}
              className="flex items-center gap-3 rounded-xl border border-[#e5e3f1] bg-[#faf9fd] p-3"
            >
              <TicketQRCode
                payload={t.qrToken}
                code={t.ticketCode}
                alt={`QR for ${t.ticketCode}`}
                compact
                testId={`booking-qr-${t.ticketCode}`}
              />
              <div className="min-w-0 flex-1 text-xs">
                <p className="truncate font-bold text-[#111319]">{t.tierName}</p>
                <p className="text-[11px] text-[#555c6e]">{t.status}</p>
              </div>
            </div>
          ))}
        </div>
      ) : null}

      {/* Refund / Cancel controls */}
      {isConfirmed && !linkedRefund ? (
        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-[#e5e3f1] pt-3 text-xs">
          <input
            type="text"
            value={refundReason}
            onChange={(e) => onRefundReasonChange(e.target.value)}
            placeholder="Reason for refund (optional)"
            className="min-h-9 min-w-[180px] flex-1 rounded-full border border-[#e5e3f1] px-3 text-xs outline-none focus:border-[#5b3df5]"
          />
          <button
            type="button"
            onClick={() => onRequestRefund(b.id)}
            className="min-h-9 rounded-full border border-[#e5e3f1] px-3.5 font-semibold text-[#555c6e] hover:border-[#5b3df5] hover:text-[#111319]"
          >
            Request refund
          </button>
          <button
            type="button"
            onClick={() => onCancel(b.id)}
            className="min-h-9 rounded-full border border-rose-200 px-3.5 font-semibold text-rose-700 hover:bg-rose-50"
          >
            Cancel
          </button>
        </div>
      ) : linkedRefund ? (
        <p className="mt-3 text-xs font-medium text-[#555c6e]">
          Refund status: <span className="font-bold text-[#111319]">{linkedRefund.status}</span>
        </p>
      ) : null}
    </article>
  );
}
