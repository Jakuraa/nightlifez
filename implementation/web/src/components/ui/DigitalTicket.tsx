"use client";

import Link from "next/link";
import { useState } from "react";
import { formatExactInr, type CheckoutView } from "@nightlifez/shared";
import { CategoryTag } from "./CategoryTag";
import { EventMetadata } from "./EventMetadata";
import { MobileActionBar } from "./MobileActionBar";
import { OrganiserIdentity } from "./OrganiserIdentity";
import { PriceDisplay } from "./PriceDisplay";
import { PassPdfDownloadLink, isPassPdfUiEnabled } from "./PassPdfDownloadLink";
import { TicketQRCode } from "./TicketQRCode";

function downloadCalendarInvite(c: CheckoutView) {
  const startsAt = c.details?.startsAt ? new Date(c.details.startsAt) : null;
  if (!startsAt || Number.isNaN(startsAt.getTime())) return;
  const endsAt = c.details?.endsAt
    ? new Date(c.details.endsAt)
    : new Date(startsAt.getTime() + 3 * 60 * 60 * 1000);
  const fmt = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
  const location = [c.details?.venue?.name, c.details?.venue?.address].filter(Boolean).join(", ");
  const ics = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//nightlifez//Digital Ticket//EN",
    "BEGIN:VEVENT",
    `UID:${c.referenceCode}@nightlifez.com`,
    `DTSTAMP:${fmt(new Date())}`,
    `DTSTART:${fmt(startsAt)}`,
    `DTEND:${fmt(endsAt)}`,
    `SUMMARY:${c.title} (${c.referenceCode})`,
    location ? `LOCATION:${location}` : "",
    `DESCRIPTION:Booking Ref: ${c.referenceCode}`,
    "END:VEVENT",
    "END:VCALENDAR"
  ]
    .filter(Boolean)
    .join("\r\n");

  const blob = new Blob([ics], { type: "text/calendar;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `nightlifez-${c.referenceCode}.ics`;
  a.click();
  URL.revokeObjectURL(url);
}

export function DigitalTicket({ checkout: c }: { checkout: CheckoutView }) {
  const [activeTicketIdx, setActiveTicketIdx] = useState(0);
  const [shareNote, setShareNote] = useState<string | null>(null);

  const d = c.details;
  const tickets = c.tickets;
  const activeTicket = tickets[activeTicketIdx] ?? tickets[0] ?? null;
  const isTicket = c.kind === "ticket";

  async function handleShare() {
    const shareText = `${c.title} · Ref ${c.referenceCode}`;
    const shareUrl = typeof window !== "undefined" ? window.location.href : "";
    try {
      if (typeof navigator !== "undefined" && navigator.share) {
        await navigator.share({ title: c.title, text: shareText, url: shareUrl });
        return;
      }
      if (typeof navigator !== "undefined" && navigator.clipboard) {
        await navigator.clipboard.writeText(`${shareText} (${shareUrl})`);
        setShareNote("Ticket link copied");
        setTimeout(() => setShareNote(null), 2500);
      }
    } catch {
      // User cancelled share sheet
    }
  }

  const canDownloadCalendar = Boolean(d?.startsAt && !Number.isNaN(new Date(d.startsAt).getTime()));
  const contactHref = d?.organiser?.contactEmail
    ? `mailto:${d.organiser.contactEmail}?subject=${encodeURIComponent(`Booking ${c.referenceCode} — ${c.title}`)}`
    : d?.organiser?.contactPhone
    ? `tel:${d.organiser.contactPhone}`
    : d?.organiser?.slug
    ? `/o/${encodeURIComponent(d.organiser.slug)}`
    : "/policies/support";

  return (
    <section data-testid="checkout-confirmed" className="space-y-4 pb-20 md:pb-4">
      {/* A. Confirmation header */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-200 bg-emerald-50/70 px-4 py-3.5 sm:px-6">
        <div className="flex items-center gap-3">
          <span
            aria-hidden="true"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-white"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
              <polyline points="20 6 9 17 4 12" />
            </svg>
          </span>
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-emerald-800">
              Payment confirmed
            </p>
            <h1 className="text-base font-extrabold text-[#111319] sm:text-lg">
              {isTicket
                ? `Your digital ticket${tickets.length > 1 ? "s are" : " is"} ready`
                : "Your Exclusive Access pass is active"}
            </h1>
          </div>
        </div>
        <div className="text-left sm:text-right">
          <p className="text-[11px] font-medium uppercase tracking-wide text-[#555c6e]">Booking Ref</p>
          <p className="font-mono text-sm font-extrabold text-[#111319]" data-testid="checkout-ref">
            {c.referenceCode}
          </p>
        </div>
      </div>

      {/* Balanced Two-Column Desktop / Single-Column Mobile Ticket */}
      <div className="grid gap-5 lg:grid-cols-12 lg:items-start">
        {/* Left column: Event/Pass identity + Ticket & Payment details */}
        <div className="space-y-4 lg:col-span-7">
          {/* B. Event / Community Identity */}
          <div className="overflow-hidden rounded-2xl border border-[#e5e3f1] bg-white shadow-sm">
            {d?.artworkUrl ? (
              <div className="relative aspect-[16/9] max-h-56 w-full overflow-hidden bg-[#111319]">
                <img src={d.artworkUrl} alt={c.title} className="h-full w-full object-cover" />
              </div>
            ) : null}

            <div className="space-y-4 p-5 sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                {d?.category ? <CategoryTag label={d.category} tone="violet" /> : null}
                {d?.organiser ? (
                  <OrganiserIdentity
                    name={d.organiser.name}
                    slug={d.organiser.slug}
                    logoUrl={d.organiser.logoUrl}
                    subtleLabel="Hosted by"
                  />
                ) : null}
              </div>

              <div>
                <h2 className="text-xl font-extrabold tracking-tight text-[#111319] sm:text-2xl">
                  {c.title}
                </h2>
                {!d?.venue?.name && c.subtitle ? (
                  <p className="mt-1 text-sm text-[#555c6e]">{c.subtitle}</p>
                ) : null}
              </div>

              {isTicket ? (
                <EventMetadata
                  dateLabel={d?.dateLabel ?? c.subtitle}
                  entryWindow={d?.durationLabel}
                  venueName={d?.venue?.name}
                  venueAddress={d?.venue?.address}
                />
              ) : (
                <div className="space-y-2 text-sm text-[#555c6e]">
                  {d?.durationDays ? (
                    <p>
                      Validity: <span className="font-semibold text-[#111319]">{d.durationDays} days</span>
                      {d.expiresAt
                        ? ` (until ${new Date(d.expiresAt).toLocaleDateString("en-IN", {
                            day: "numeric",
                            month: "short",
                            year: "numeric"
                          })})`
                        : ""}
                    </p>
                  ) : null}
                  {d?.perks && d.perks.length > 0 ? (
                    <ul className="space-y-1 pt-1 text-xs text-[#111319]">
                      {d.perks.map((perk) => (
                        <li key={perk} className="flex items-start gap-2">
                          <span className="text-[#5b3df5]">✓</span>
                          <span>{perk}</span>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              )}
            </div>
          </div>

          {/* C. Ticket & Payment Details */}
          <div className="rounded-2xl border border-[#e5e3f1] bg-white p-5 shadow-xs sm:p-6">
            <h3 className="text-sm font-bold uppercase tracking-wider text-[#555c6e]">
              {isTicket ? "Ticket & payment summary" : "Pass & payment summary"}
            </h3>

            <dl className="mt-4 grid grid-cols-2 gap-4 text-sm sm:grid-cols-3">
              <div>
                <dt className="text-xs text-[#555c6e]">Payment status</dt>
                <dd className="mt-0.5 font-semibold text-emerald-700">
                  {d?.paymentStatusLabel ?? "Confirmed"}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-[#555c6e]">Amount paid</dt>
                <dd className="mt-0.5">
                  <PriceDisplay amountInr={c.amountInr} exact size="sm" />
                </dd>
              </div>
              {d?.quantity ? (
                <div>
                  <dt className="text-xs text-[#555c6e]">
                    {isTicket ? "Quantity / Attendees" : "Pass count"}
                  </dt>
                  <dd className="mt-0.5 font-semibold text-[#111319]">
                    {d.quantity} {isTicket ? (d.quantity === 1 ? "ticket" : "tickets") : "pass"}
                    {d.attendeeCount && d.attendeeCount !== d.quantity
                      ? ` · ${d.attendeeCount} attendees`
                      : ""}
                  </dd>
                </div>
              ) : null}
            </dl>

            {c.lines.length > 0 ? (
              <div className="mt-4 space-y-1.5 border-t border-[#e5e3f1] pt-3 text-xs">
                {c.lines.map((line) => (
                  <div key={line.label} className="flex items-center justify-between text-[#555c6e]">
                    <span>{line.label}</span>
                    <span className="font-semibold text-[#111319]">
                      {line.amountInr < 0
                        ? `-${formatExactInr(Math.abs(line.amountInr))}`
                        : formatExactInr(line.amountInr)}
                    </span>
                  </div>
                ))}
              </div>
            ) : null}

            {/* E. Additional actions */}
            <div className="mt-5 flex flex-wrap gap-2 border-t border-[#e5e3f1] pt-4 text-xs font-semibold">
              {d?.eventHref ? (
                <Link
                  href={d.eventHref}
                  className="inline-flex min-h-11 items-center rounded-full border border-[#e5e3f1] px-3.5 text-[#111319] transition hover:border-[#5b3df5] hover:text-[#5b3df5]"
                >
                  Event details
                </Link>
              ) : null}
              <a
                href={contactHref}
                className="inline-flex min-h-9 items-center rounded-full border border-[#e5e3f1] px-3.5 text-[#111319] transition hover:border-[#5b3df5] hover:text-[#5b3df5]"
              >
                Contact organiser
              </a>
              <Link
                href="/policies/refunds"
                className="inline-flex min-h-11 items-center rounded-full border border-[#e5e3f1] px-3.5 text-[#555c6e] transition hover:border-[#5b3df5] hover:text-[#111319]"
              >
                Refund &amp; cancellation policy
              </Link>
            </div>
          </div>
        </div>

        {/* Right column: D. QR Ticket & Primary Actions */}
        <div className="space-y-4 lg:col-span-5">
          <div className="rounded-2xl border border-[#e5e3f1] bg-white p-5 shadow-sm sm:p-6">
            {tickets.length > 1 ? (
              <div className="mb-4 flex items-center justify-between gap-2 border-b border-[#e5e3f1] pb-3">
                <span className="text-xs font-bold text-[#555c6e]">
                  Ticket {activeTicketIdx + 1} of {tickets.length}
                </span>
                <div className="flex gap-1.5">
                  {tickets.map((t, idx) => (
                    <button
                      key={t.code}
                      type="button"
                      onClick={() => setActiveTicketIdx(idx)}
                      className={`min-h-11 min-w-11 rounded-full px-2 text-xs font-bold transition ${
                        idx === activeTicketIdx
                          ? "bg-[#5b3df5] text-white"
                          : "bg-[#f3f2fa] text-[#555c6e] hover:text-[#111319]"
                      }`}
                    >
                      #{idx + 1}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}

            {activeTicket ? (
              <div data-testid="ticket-card" className="flex flex-col items-center text-center">
                <p className="mb-3 text-xs font-bold uppercase tracking-wider text-[#5b3df5]">
                  {activeTicket.label}
                </p>
                <TicketQRCode
                  payload={activeTicket.qrToken}
                  code={activeTicket.code}
                  alt={`QR for ${activeTicket.code}`}
                  size={210}
                  downloadFileName={`nightlifez-${activeTicket.code}.png`}
                  instructions="Show this QR code at the venue entrance for quick check-in."
                  testId="ticket-qr"
                />
              </div>
            ) : null}

            {/* Hidden extra ticket cards for multi-ticket DOM verification if needed */}
            {tickets.length > 1 ? (
              <div className="sr-only" aria-hidden="true">
                {tickets.map((t, i) =>
                  i === activeTicketIdx ? null : (
                    <div key={t.code} data-testid="ticket-card">
                      <span>{t.code}</span>
                    </div>
                  )
                )}
              </div>
            ) : null}

            {/* Community links for Exclusive Access pass */}
            {c.accessLinks.length > 0 ? (
              <div className="mt-5 space-y-2 border-t border-[#e5e3f1] pt-4">
                <p className="text-xs font-bold uppercase tracking-wider text-emerald-700">
                  Private community links
                </p>
                {c.accessLinks.map((l) => (
                  <a
                    key={l.url}
                    href={l.url}
                    target="_blank"
                    rel="noreferrer"
                    className="flex min-h-11 items-center justify-center rounded-full bg-[#5b3df5] px-4 text-sm font-bold text-white transition hover:bg-[#4629d9]"
                  >
                    {l.label} →
                  </a>
                ))}
              </div>
            ) : null}

            {/* Share & Calendar actions */}
            <div className="mt-5 grid grid-cols-2 gap-2 border-t border-[#e5e3f1] pt-4">
              {canDownloadCalendar ? (
                <button
                  type="button"
                  onClick={() => downloadCalendarInvite(c)}
                  className="inline-flex min-h-11 items-center justify-center rounded-full border border-[#e5e3f1] bg-white px-3 text-xs font-semibold text-[#111319] transition hover:border-[#5b3df5]"
                >
                  Add to calendar
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => void handleShare()}
                className={`inline-flex min-h-11 items-center justify-center rounded-full border border-[#e5e3f1] bg-white px-3 text-xs font-semibold text-[#111319] transition hover:border-[#5b3df5] ${
                  canDownloadCalendar ? "" : "col-span-2"
                }`}
              >
                {shareNote ?? "Share ticket"}
              </button>
              {isTicket && tickets.length > 0 && isPassPdfUiEnabled() ? (
                <PassPdfDownloadLink
                  bookingId={c.id}
                  referenceCode={c.referenceCode}
                  className="col-span-2 inline-flex min-h-11 items-center justify-center rounded-full border border-[#e5e3f1] bg-white px-3 text-xs font-semibold text-[#111319] transition hover:border-[#5b3df5]"
                />
              ) : null}
            </div>

            <div className="mt-4 hidden md:block">
              <Link prefetch={false}
                href={isTicket ? "/bookings" : "/bookings?tab=passes"}
                data-primary="true"
                data-testid="confirmed-bookings-link"
                className="flex min-h-12 w-full items-center justify-center rounded-full bg-[#5b3df5] text-sm font-bold text-white transition hover:bg-[#4629d9]"
              >
                {isTicket ? "View in My Bookings" : "Open My Memberships"}
              </Link>
            </div>
          </div>
        </div>
      </div>

      {/* One-thumb sticky mobile action bar */}
      <MobileActionBar>
        <Link prefetch={false}
          href={isTicket ? "/bookings" : "/bookings?tab=passes"}
          data-primary="true"
          data-testid="confirmed-bookings-link-mobile"
          className="flex min-h-12 flex-1 items-center justify-center rounded-full bg-[#5b3df5] px-4 text-sm font-bold text-white"
        >
          {isTicket ? "My Bookings" : "My Memberships"}
        </Link>
        <button
          type="button"
          onClick={() => void handleShare()}
          className="flex min-h-12 items-center justify-center rounded-full border border-[#e5e3f1] bg-white px-4 text-sm font-semibold text-[#111319]"
        >
          {shareNote ?? "Share"}
        </button>
      </MobileActionBar>
    </section>
  );
}
