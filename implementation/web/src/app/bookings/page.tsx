"use client";

import Link from "next/link";
import QRCode from "qrcode";
import { useEffect, useState } from "react";
import {
  formatInr,
  isBookingConfirmedStatus,
  isRealPaidBooking,
  SEED_CITIES,
  type BookingRecord,
  type EventRsvpRecord,
  type MembershipRecord,
  type RefundRequest
} from "@nightlifez/shared";
import { AppHeader } from "@/components/AppHeader";
import { SafetyReportButton } from "@/components/SafetyReportButton";
import { ShareInviteButton } from "@/components/ShareInviteButton";
import { MyPlace } from "@/components/market/Me";
import { MARKET } from "@/lib/market";
import { MembershipWalletView } from "@/components/ui/MembershipWalletView";
import { PassPdfDownloadLink } from "@/components/ui/PassPdfDownloadLink";

function TicketQrGraphic({ code, token, eventTitle }: { code: string; token?: string; eventTitle?: string }) {
  const payload = token || code;
  const [dataUrl, setDataUrl] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    QRCode.toDataURL(payload, { width: 220, margin: 1, errorCorrectionLevel: "M" })
      .then((url) => {
        if (!cancelled) setDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setDataUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [payload]);

  function downloadPass() {
    if (!dataUrl) return;
    const a = document.createElement("a");
    a.href = dataUrl;
    a.download = `nightlifez-pass-${code}.png`;
    a.click();
  }

  return (
    <div className="inline-flex flex-col items-center rounded-2xl border border-[#e4e6f0] bg-white p-3">
      {dataUrl ? (
        <img src={dataUrl} alt={`QR pass for ${eventTitle ?? code}`} className="h-24 w-24 rounded-lg" />
      ) : (
        <div className="flex h-24 w-24 items-center justify-center rounded-lg bg-[#f6f7fb] text-[10px] text-[#5e6473]">
          QR loading...
        </div>
      )}
      <span className="mt-2 font-mono text-[10px] font-bold text-[#5e6473]">{code}</span>
      {dataUrl ? (
        <button
          type="button"
          onClick={downloadPass}
          data-testid={`download-pass-${code}`}
          className="mt-1.5 rounded-lg bg-[#ebf0ff] px-2.5 py-1 text-[10px] font-bold text-[#1f4fe0] hover:bg-[#cbd9ff]"
        >
          Download QR
        </button>
      ) : null}
    </div>
  );
}

function downloadBookingReceipt(b: BookingRecord) {
  const realPaid = isRealPaidBooking(b);
  const statusDisplay = realPaid
    ? "PAID / PAYMENT VERIFIED"
    : b.status === "CONFIRMED_DEMO"
    ? "DEMO / NO CHARGE"
    : b.status;
  const lines = [
    `nightlifez · Digital Ticket & Receipt`,
    `Reference: ${b.referenceCode}`,
    `Event: ${b.eventTitle}`,
    `Date: ${b.dateLabel}`,
    `Venue: ${b.venueName}`,
    `Status: ${statusDisplay}`,
    `Amount ${realPaid ? "Paid" : "Value"}: ${formatInr(b.totalInr)} (Fees/GST: ${formatInr(b.convenienceFeeInr + b.gstInr)})`,
    ...(b.paymentRef ? [`Payment Ref: ${b.paymentRef}`] : []),
    `Items:`,
    ...b.items.map((it) => `  - ${it.quantity} x ${it.tierName} (${formatInr(it.unitPriceInr)})`),
    ...(b.tickets ?? []).map((t) => `Pass: ${t.ticketCode} [${t.status}]`)
  ].join("\n");
  const blob = new Blob([lines], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `nightlifez-receipt-${b.referenceCode}.txt`;
  a.click();
  URL.revokeObjectURL(url);
}

export default function Page() { return MARKET ? <MyPlace part="tickets" /> : <BookingsWallet />; }
function BookingsWallet() {
  const [bookings, setBookings] = useState<BookingRecord[]>([]);
  const [rsvps, setRsvps] = useState<EventRsvpRecord[]>([]);
  const [refunds, setRefunds] = useState<RefundRequest[]>([]);
  const [passes, setPasses] = useState<MembershipRecord[]>([]);
  const [passesCount, setPassesCount] = useState<number | null>(null);
  const [tab, setTab] = useState<"upcoming" | "passes" | "rsvps" | "past">("upcoming");
  const [loading, setLoading] = useState(true);
  const [refundReasonByBooking, setRefundReasonByBooking] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<string | null>(null);

  const [recoverRef, setRecoverRef] = useState("");
  const [recoverEmail, setRecoverEmail] = useState("");
  const [recoverCode, setRecoverCode] = useState("");
  const [recoverStep, setRecoverStep] = useState<"request" | "verify">("request");

  async function loadBookings() {
    setLoading(true);
    try {
      const [bRes, rRes, rsvpRes, pRes] = await Promise.all([
        fetch("/api/bookings", { cache: "no-store" }),
        fetch("/api/refunds", { cache: "no-store" }),
        fetch("/api/rsvps", { cache: "no-store" }),
        fetch("/api/exclusive-access?scope=wallet", { cache: "no-store" })
      ]);
      const loadedPasses = pRes.ok ? ((await pRes.json()).memberships ?? []) : [];
      setPasses(loadedPasses);
      setPassesCount(loadedPasses.length);
      if (bRes.ok) {
        const bJson = await bRes.json();
        setBookings(bJson.bookings ?? []);
      } else {
        setBookings([]);
      }
      if (rRes.ok) {
        const rJson = await rRes.json();
        setRefunds(rJson.refunds ?? []);
      }
      if (rsvpRes.ok) {
        const rsvpJson = await rsvpRes.json();
        setRsvps(rsvpJson.rsvps ?? []);
      } else {
        setRsvps([]);
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    const searchTab = new URLSearchParams(window.location.search).get("tab");
    if (searchTab === "passes" || searchTab === "rsvps" || searchTab === "past" || searchTab === "upcoming") {
      setTab(searchTab);
    }
    const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ""));
    const token = hashParams.get("walletToken");
    if (token) {
      fetch("/api/bookings/wallet-session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ walletToken: token })
      })
        .catch(() => {})
        .finally(() => {
          window.history.replaceState({}, "", "/bookings");
          void loadBookings();
        });
    } else {
      void loadBookings();
    }
  }, []);

  async function handleRecoverWallet(e: React.FormEvent) {
    e.preventDefault();
    setNotice(null);
    const res = await fetch("/api/bookings/wallet-recover", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        referenceCode: recoverRef,
        attendeeEmail: recoverEmail,
        ...(recoverStep === "verify" ? { verificationCode: recoverCode } : {})
      })
    });
    const json = await res.json();
    if (!res.ok) {
      setNotice(json?.error ?? "Could not recover guest wallet.");
      return;
    }
    if (recoverStep === "request") {
      setRecoverStep("verify");
      setNotice(json?.message ?? "Verification code sent to your booking email.");
      return;
    }
    setRecoverStep("request");
    setRecoverCode("");
    setNotice("Guest wallet session restored.");
    await loadBookings();
  }

  async function handleCancel(id: string) {
    setNotice(null);
    const res = await fetch(`/api/bookings/${encodeURIComponent(id)}/cancel`, { method: "POST" });
    const json = await res.json();
    if (!res.ok) {
      setNotice(json?.error ?? "Could not cancel booking");
      return;
    }
    setNotice("Booking cancelled and inventory restored.");
    await loadBookings();
  }

  async function handleRequestRefund(bookingId: string) {
    setNotice(null);
    const reason = refundReasonByBooking[bookingId]?.trim() || "Schedule change — requesting sandbox refund review";
    const res = await fetch("/api/refunds", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bookingId, reason })
    });
    const json = await res.json();
    if (!res.ok) {
      setNotice(json?.error ?? "Could not submit refund request");
      return;
    }
    setNotice("Refund request submitted for review.");
    await loadBookings();
  }

  const visibleBookings = bookings.filter((b) =>
    tab === "upcoming"
      ? isBookingConfirmedStatus(b.status) ||
        b.status === "REFUND_PENDING" ||
        b.status === "AWAITING_PAYMENT_VERIFICATION" ||
        b.status === "PENDING_APPROVAL" ||
        b.status === "APPROVED_AWAITING_PAYMENT"
      : b.status === "CANCELLED" || b.status === "REFUNDED" || b.status === "REJECTED" || b.status === "EXPIRED"
  );

  return (
    <div className="min-h-screen pb-14">
      <AppHeader cities={SEED_CITIES} />

      <main className="mx-auto max-w-4xl space-y-6 px-3 py-6 sm:px-6">
        {tab !== "passes" && passes.some((m) => m.status === "PENDING_PAYMENT" || m.status === "AWAITING_VERIFICATION") ? (
          <section className="space-y-2 rounded-2xl border border-[#e4e6f0] bg-white p-4" data-testid="passes-in-progress">
            <h2 className="text-sm font-extrabold text-[#111319]">Passes in progress</h2>
            {passes
              .filter((m) => m.status === "PENDING_PAYMENT" || m.status === "AWAITING_VERIFICATION")
              .map((m) => (
                <div key={m.id} className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm text-[#111319]">
                    {m.planName ?? "Exclusive Access"} · <span className="font-mono">{m.referenceCode}</span>
                  </span>
                  <Link prefetch={false}
                    href={`/checkout/pass/${encodeURIComponent(m.id)}`}
                    data-testid={`pass-continue-${m.referenceCode}`}
                    className="inline-flex min-h-11 items-center rounded-xl nlz-rgb px-4 text-sm font-bold text-white"
                  >
                    {m.status === "PENDING_PAYMENT" ? "Continue to pay" : "See payment status"}
                  </Link>
                </div>
              ))}
          </section>
        ) : null}
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="text-2xl font-extrabold tracking-tight text-[#111319]">My Tickets &amp; Digital Passes</h1>
              <p className="text-sm text-[#555c6e]">
                Event tickets, Exclusive Access passes, Free RSVPs, and receipts in one place.
              </p>
            </div>
            <Link prefetch={false}
              href="/exclusive-access"
              className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-[#e5e8ef] bg-white px-4 text-xs font-bold text-[#111319] transition hover:border-[#1f4fe0] hover:text-[#1f4fe0]"
            >
              Explore Exclusive Access →
            </Link>
          </div>

          <div
            role="tablist"
            aria-label="Ticket and pass categories"
            className="flex gap-1.5 overflow-x-auto rounded-2xl border border-[#e5e8ef] bg-white p-1.5 text-xs font-bold no-scrollbar"
          >
            <button
              type="button"
              role="tab"
              aria-selected={tab === "upcoming"}
              data-testid="event-tickets-tab"
              onClick={() => setTab("upcoming")}
              className={`min-h-10 shrink-0 rounded-xl px-4 transition ${
                tab === "upcoming" ? "nlz-rgb text-white" : "text-[#555c6e] hover:text-[#111319]"
              }`}
            >
              Event Tickets ({bookings.filter((b) => isBookingConfirmedStatus(b.status) || b.status === "REFUND_PENDING" || b.status === "PENDING_APPROVAL" || b.status === "APPROVED_AWAITING_PAYMENT" || b.status === "AWAITING_PAYMENT_VERIFICATION").length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "passes"}
              data-testid="exclusive-passes-tab"
              onClick={() => setTab("passes")}
              className={`min-h-10 shrink-0 rounded-xl px-4 transition ${
                tab === "passes" ? "nlz-rgb text-white" : "text-[#555c6e] hover:text-[#111319]"
              }`}
            >
              Exclusive Access Passes{passesCount !== null ? ` (${passesCount})` : ""}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "rsvps"}
              onClick={() => setTab("rsvps")}
              data-testid="my-rsvps-tab"
              className={`min-h-10 shrink-0 rounded-xl px-4 transition ${
                tab === "rsvps" ? "nlz-rgb text-white" : "text-[#555c6e] hover:text-[#111319]"
              }`}
            >
              My RSVPs ({rsvps.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "past"}
              onClick={() => setTab("past")}
              className={`min-h-10 shrink-0 rounded-xl px-4 transition ${
                tab === "past" ? "bg-[#111319] text-white" : "text-[#555c6e] hover:text-[#111319]"
              }`}
            >
              Cancelled / Refunded
            </button>
          </div>
        </div>

        {notice ? (
          <div className="rounded-xl bg-[#ebf0ff] px-4 py-2.5 text-xs font-bold text-[#1f4fe0]">
            {notice}
          </div>
        ) : null}

        {tab === "passes" ? (
          <MembershipWalletView
            embedded
            onCountChange={(count) => setPassesCount(count)}
          />
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#e4e6f0] bg-white px-4 py-3 text-xs text-[#5e6473]">
              <span>Showing bookings for your signed-in account or secure guest wallet session.</span>
              <button
                type="button"
                onClick={() => void loadBookings()}
                className="rounded-xl bg-[#111319] px-4 py-2 text-xs font-bold text-white"
              >
                Refresh Wallet
              </button>
            </div>

            <form onSubmit={handleRecoverWallet} className="grid grid-cols-1 gap-2 rounded-2xl border border-[#e4e6f0] bg-white p-3 text-xs sm:flex sm:flex-wrap">
              <input
                type="text"
                value={recoverRef}
                onChange={(e) => setRecoverRef(e.target.value)}
                placeholder="Booking Ref (e.g. NLZ-123456)"
                className="w-full min-w-0 rounded-xl border border-[#e4e6f0] px-3 py-2 sm:flex-1"
              />
              <input
                type="email"
                value={recoverEmail}
                onChange={(e) => setRecoverEmail(e.target.value)}
                placeholder="Booking email"
                className="w-full min-w-0 rounded-xl border border-[#e4e6f0] px-3 py-2 sm:flex-1"
              />
              {recoverStep === "verify" ? (
                <input
                  type="text"
                  value={recoverCode}
                  onChange={(e) => setRecoverCode(e.target.value)}
                  placeholder="6-digit email code"
                  className="w-full rounded-xl border border-[#e4e6f0] px-3 py-2 font-mono sm:w-40"
                />
              ) : null}
              <button
                type="submit"
                className="w-full rounded-xl border border-[#e4e6f0] bg-[#f6f7fb] px-4 py-2 font-bold text-[#111319] sm:w-auto"
              >
                {recoverStep === "verify" ? "Verify & Restore" : "Send Recovery Code"}
              </button>
            </form>

            {loading ? (
              <div className="rounded-2xl border border-[#e4e6f0] bg-white p-8 text-center text-sm text-[#5e6473]">
                Loading digital ticket wallet...
              </div>
            ) : tab === "rsvps" ? (
          <section id="my-rsvps" className="space-y-4" data-testid="my-rsvps-section">
            {rsvps.length === 0 ? (
              <div className="rounded-3xl border border-[#e4e6f0] bg-white p-8 text-center">
                <p className="text-sm text-[#5e6473]">No Free RSVPs found for your verified mobile number yet.</p>
                <Link
                  href="/events"
                  className="mt-4 inline-block rounded-full nlz-rgb px-5 py-2.5 text-xs font-bold text-white"
                >
                  Discover Events with Free RSVP
                </Link>
              </div>
            ) : (
              rsvps.map((r) => (
                <div key={r.id} className="rounded-3xl border border-[#e4e6f0] bg-white p-5 shadow-sm">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="min-w-0 flex-1">
                      <span
                        className={`inline-block rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                          r.status === "CONFIRMED"
                            ? "bg-[#dcfce7] text-[#16a34a]"
                            : r.status === "WAITLISTED"
                            ? "bg-[#fef3c7] text-[#d97706]"
                            : r.status === "CHECKED_IN"
                            ? "bg-[#e0e7ff] text-[#4338ca]"
                            : "bg-[#fee2e2] text-[#dc2626]"
                        }`}
                      >
                        {r.status}
                      </span>
                      <h2 className="mt-2 text-lg font-extrabold text-[#111319]">
                        {r.eventTitle ?? r.eventSlug ?? "Event RSVP"}
                      </h2>
                      <p className="text-xs text-[#5e6473]">
                        {r.dateLabel ?? "Upcoming"} {r.venueName ? `· ${r.venueName}` : ""}
                      </p>
                      <p className="mt-1 text-xs font-bold text-[#111319]">
                        {r.guestCount} {r.guestCount === 1 ? "guest" : "guests"} · {r.phone} · Ref {r.referenceCode}
                      </p>
                    </div>
                    {r.status === "CONFIRMED" || r.status === "CHECKED_IN" ? (
                      <TicketQrGraphic code={r.passCode} token={r.qrToken} eventTitle={r.eventTitle} />
                    ) : null}
                  </div>
                  <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#e4e6f0] pt-3">
                    <div className="flex flex-wrap items-center gap-2">
                      {r.eventSlug ? (
                        <>
                          <Link
                            href={`/events/${r.eventSlug}`}
                            className="rounded-xl border border-[#e4e6f0] px-3 py-1.5 text-xs font-bold text-[#111319]"
                          >
                            Event Details
                          </Link>
                          <ShareInviteButton
                            path={`/events/${r.eventSlug}`}
                            title={r.eventTitle ?? "NIGHTLIFEZ Event"}
                            text={`I'm going to ${r.eventTitle ?? "this event"} — join me!`}
                            label="Invite +1"
                          />
                        </>
                      ) : null}
                      <SafetyReportButton
                        contextTitle={r.eventTitle ?? r.passCode}
                        contextSlug={r.eventSlug ?? r.passCode}
                        label="Safety help"
                      />
                    </div>
                    {r.status !== "CANCELLED" && r.status !== "CHECKED_IN" ? (
                      <button
                        type="button"
                        onClick={async () => {
                          const res = await fetch(`/api/rsvps/${encodeURIComponent(r.id)}/cancel`, { method: "POST" });
                          if (res.ok) {
                            setNotice("RSVP cancelled.");
                            await loadBookings();
                          }
                        }}
                        className="rounded-xl border border-[#dc2626] px-3 py-1.5 text-xs font-bold text-[#dc2626] hover:bg-[#fee2e2]"
                      >
                        Cancel RSVP
                      </button>
                    ) : null}
                  </div>
                </div>
              ))
            )}
          </section>
        ) : visibleBookings.length === 0 ? (
          <div className="rounded-3xl border border-[#e4e6f0] bg-white p-8 text-center">
            <p className="text-sm text-[#5e6473]">
              No {tab === "upcoming" ? "active" : "cancelled or refunded"} bookings found.
            </p>
            <Link
              href="/events"
              className="mt-4 inline-block rounded-full nlz-rgb px-5 py-2.5 text-xs font-bold text-white"
            >
              Explore Events
            </Link>
          </div>
        ) : (
          <div className="space-y-4">
            {visibleBookings.map((b) => {
              const linkedRefund = refunds.find((r) => r.bookingId === b.id);
              const realPaid = isRealPaidBooking(b);
              const isConfirmed = isBookingConfirmedStatus(b.status);
              const badgeLabel = realPaid
                ? "PAID / PAYMENT VERIFIED"
                : b.status === "CONFIRMED_DEMO"
                ? "DEMO / NO CHARGE"
                : b.status === "AWAITING_PAYMENT_VERIFICATION"
                ? b.paymentSubmittedAt
                  ? "PAYMENT CLAIMED · AWAITING VERIFICATION"
                  : "PENDING DIRECT UPI PAYMENT"
                : b.status;
              return (
                <div
                  key={b.id}
                  data-testid={`booking-card-${b.referenceCode}`}
                  className="rounded-3xl border border-[#e4e6f0] bg-white p-5 shadow-sm"
                >
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="min-w-0 flex-1">
                      <span
                        data-testid={`booking-status-badge-${b.referenceCode}`}
                        className={`inline-block rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                          isConfirmed
                            ? "bg-[#dcfce7] text-[#16a34a]"
                            : b.status === "REFUND_PENDING" || b.status === "AWAITING_PAYMENT_VERIFICATION" || b.status === "PENDING_APPROVAL"
                            ? "bg-[#fef3c7] text-[#d97706]"
                            : "bg-[#fee2e2] text-[#dc2626]"
                        }`}
                      >
                        {badgeLabel}
                      </span>
                      <h2 className="mt-2 text-lg font-extrabold text-[#111319]">{b.eventTitle}</h2>
                      <p className="text-xs text-[#5e6473]">
                        {b.dateLabel} · {b.venueName}
                      </p>
                      <p className="mt-1 text-xs font-bold text-[#111319]">
                        {b.attendeeName}
                        {b.attendeeEmail ? ` (${b.attendeeEmail})` : b.attendeePhone ? ` (${b.attendeePhone})` : ""} · Ref {b.referenceCode}
                      </p>
                      {realPaid && b.paymentRef ? (
                        <p className="mt-1 font-mono text-[11px] text-[#16a34a]">
                          Verified Ref: {b.paymentRef}
                          {b.paymentVerifiedAt ? ` · ${new Date(b.paymentVerifiedAt).toLocaleString()}` : ""}
                        </p>
                      ) : null}
                      <div className="mt-3 space-y-1 text-xs text-[#5e6473]">
                        {b.items.map((item) => (
                          <div key={item.tierId}>
                            {item.quantity} × {item.tierName} ({formatInr(item.unitPriceInr)})
                          </div>
                        ))}
                      </div>
                      {linkedRefund ? (
                        <div className="mt-2 rounded-xl bg-[#fef3c7] px-3 py-1.5 text-xs font-bold text-[#92400e]">
                          Refund Request: {linkedRefund.status} ({linkedRefund.reason})
                        </div>
                      ) : null}
                    </div>

                    {isConfirmed ? (
                      <TicketQrGraphic
                        code={b.tickets?.[0]?.ticketCode ?? b.referenceCode}
                        token={b.tickets?.[0]?.qrToken}
                        eventTitle={b.eventTitle}
                      />
                    ) : null}
                  </div>

                  {b.tickets && b.tickets.length > 0 ? (
                    <div className="mt-4 grid gap-2 sm:grid-cols-2">
                      {b.tickets.map((t) => (
                        <div
                          key={t.id}
                          className="flex items-center justify-between rounded-xl border border-[#e4e6f0] bg-[#f6f7fb] px-3 py-2 text-xs"
                        >
                          <div>
                            <div className="font-mono font-bold text-[#111319]">{t.ticketCode}</div>
                            <div className="text-[11px] text-[#5e6473]">
                              {t.tierName}
                              {t.seatLabel ? ` · Seat ${t.seatLabel}` : ""}
                            </div>
                          </div>
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                              t.status === "VALID"
                                ? "bg-[#dcfce7] text-[#16a34a]"
                                : t.status === "USED"
                                ? "bg-[#e0e7ff] text-[#4338ca]"
                                : "bg-[#fee2e2] text-[#dc2626]"
                            }`}
                          >
                            {t.status}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : null}

                  <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[#e4e6f0] pt-3">
                    <div>
                      <span
                        data-testid={`booking-amount-${b.referenceCode}`}
                        className="text-base font-extrabold text-[#111319]"
                      >
                        {formatInr(b.totalInr)}
                      </span>
                      <span
                        data-testid={`booking-payment-label-${b.referenceCode}`}
                        className={`ml-2 text-[11px] font-semibold ${realPaid ? "text-[#16a34a]" : "text-[#5e6473]"}`}
                      >
                        {realPaid
                          ? b.paymentChannel === "ORGANISER_CASH"
                            ? "Paid · Box Office Cash"
                            : "Paid via Direct UPI"
                          : b.status === "AWAITING_PAYMENT_VERIFICATION"
                          ? "Awaiting Direct UPI verification"
                          : "DEMO / NO CHARGE (Simulated booking)"}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {b.status === "AWAITING_PAYMENT_VERIFICATION" ? (
                        <Link prefetch={false}
                          href={`/checkout/ticket/${encodeURIComponent(b.id)}`}
                          data-testid={`booking-continue-${b.referenceCode}`}
                          className="inline-flex min-h-11 items-center rounded-full nlz-rgb px-4 text-sm font-bold text-white"
                        >
                          {b.paymentSubmittedAt ? "See payment status" : "Continue to pay"}
                        </Link>
                      ) : isConfirmed ? (
                        <Link prefetch={false}
                          href={`/checkout/ticket/${encodeURIComponent(b.id)}`}
                          className="inline-flex min-h-10 items-center rounded-full nlz-rgb px-4 text-xs font-bold text-white transition hover:bg-[#173bb0]"
                        >
                          Open Digital Ticket
                        </Link>
                      ) : null}
                      {isConfirmed ? <PassPdfDownloadLink bookingId={b.id} referenceCode={b.referenceCode} /> : null}
                      <button
                        type="button"
                        onClick={() => downloadBookingReceipt(b)}
                        className="rounded-xl border border-[#e4e6f0] px-3 py-1.5 text-xs font-bold text-[#111319] hover:bg-[#f6f7fb]"
                      >
                        Download Receipt
                      </button>
                      <Link
                        href={`/events/${b.eventSlug}`}
                        className="rounded-xl border border-[#e4e6f0] px-3 py-1.5 text-xs font-bold text-[#111319]"
                      >
                        Event Details
                      </Link>
                      {isConfirmed ? (
                        <ShareInviteButton
                          path={`/events/${b.eventSlug}`}
                          title={b.eventTitle}
                          text={`I've booked ${b.eventTitle} — come along!`}
                          label="Invite +1"
                        />
                      ) : null}
                      <SafetyReportButton
                        contextTitle={b.eventTitle}
                        contextSlug={b.eventSlug}
                        label="Safety help"
                      />
                      {isConfirmed ? (
                        <>
                          <input
                            type="text"
                            value={refundReasonByBooking[b.id] ?? ""}
                            onChange={(e) =>
                              setRefundReasonByBooking((prev) => ({ ...prev, [b.id]: e.target.value }))
                            }
                            placeholder="Refund reason (optional)"
                            className="rounded-xl border border-[#e4e6f0] px-2.5 py-1.5 text-xs"
                          />
                          <button
                            type="button"
                            onClick={() => void handleRequestRefund(b.id)}
                            className="rounded-xl border border-[#1f4fe0] px-3 py-1.5 text-xs font-bold text-[#1f4fe0] hover:bg-[#ebf0ff]"
                          >
                            Request Refund
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleCancel(b.id)}
                            className="rounded-xl border border-[#dc2626] px-3 py-1.5 text-xs font-bold text-[#dc2626] hover:bg-[#fee2e2]"
                          >
                            Cancel Booking
                          </button>
                        </>
                      ) : null}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
          </>
        )}
      </main>
    </div>
  );
}
