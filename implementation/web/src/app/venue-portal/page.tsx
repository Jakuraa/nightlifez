"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  formatInr,
  type BookingRecord,
  type EventRsvpRecord,
  type PulseEvent,
  type StaffInvitation,
  type TicketPass,
  type TicketScanLog,
  type Venue
} from "@nightlifez/shared";
import { BarTrendChart, HorizontalBreakdownChart } from "@/components/AnalyticsCharts";
import { PartnerHeader } from "@/components/PartnerHeader";

export default function VenuePortalPage() {
  const [venues, setVenues] = useState<Venue[]>([]);
  const [events, setEvents] = useState<PulseEvent[]>([]);
  const [bookings, setBookings] = useState<BookingRecord[]>([]);
  const [tickets, setTickets] = useState<TicketPass[]>([]);
  const [rsvps, setRsvps] = useState<EventRsvpRecord[]>([]);
  const [invitations, setInvitations] = useState<StaffInvitation[]>([]);
  const [recentScans, setRecentScans] = useState<TicketScanLog[]>([]);
  const [selectedSlug, setSelectedSlug] = useState<string>("");
  const [headline, setHeadline] = useState("");
  const [openStatusLabel, setOpenStatusLabel] = useState("");
  const [summary, setSummary] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  async function loadPortal() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/venue-portal");
      const json = await res.json();
      if (!res.ok) {
        setError(json?.error ?? "Access denied");
        return;
      }
      setVenues(json.venues ?? []);
      setEvents(json.events ?? []);
      setBookings(json.bookings ?? []);
      setTickets(json.tickets ?? []);
      setRsvps(json.rsvps ?? []);
      setInvitations(json.invitations ?? []);
      setRecentScans(json.recentScans ?? []);
      if (json.venues?.length > 0 && !selectedSlug) {
        const urlVenue =
          typeof window !== "undefined"
            ? new URLSearchParams(window.location.search).get("venue")
            : null;
        const matched = urlVenue
          ? (json.venues as Venue[]).find((v) => v.slug === urlVenue)
          : null;
        const first = matched ?? (json.venues[0] as Venue);
        setSelectedSlug(first.slug);
        setHeadline(first.headline);
        setOpenStatusLabel(first.openStatusLabel);
        setSummary(first.summary);
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadPortal();
  }, []);

  const activeVenue = venues.find((v) => v.slug === selectedSlug) ?? venues[0];

  async function handleSaveVenue(e: React.FormEvent) {
    e.preventDefault();
    if (!activeVenue) return;
    setNotice(null);
    const res = await fetch("/api/venue-portal", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        slug: activeVenue.slug,
        headline,
        openStatusLabel,
        summary
      })
    });
    const json = await res.json();
    if (!res.ok) {
      setNotice(json?.error ?? "Could not update venue");
      return;
    }
    setNotice("Venue profile updated.");
    await loadPortal();
  }

  return (
    <div className="min-h-screen pb-14">
      <PartnerHeader surfaceLabel="Venue Manager Portal" />
      <main className="mx-auto max-w-6xl space-y-6 px-3 py-6 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <span className="inline-block rounded-full bg-[#dcfce7] px-3 py-1 text-[11px] font-bold text-[#059669]">
              Venue & Partner Operations
            </span>
            <h1 className="mt-1 text-2xl font-extrabold text-[#111319]">
              Venue Profiles, Sections & Calendar
            </h1>
          </div>
          {venues.length > 0 ? (
            <select
              value={activeVenue?.slug ?? ""}
              onChange={(e) => {
                const v = venues.find((x) => x.slug === e.target.value);
                setSelectedSlug(e.target.value);
                if (v) {
                  setHeadline(v.headline);
                  setOpenStatusLabel(v.openStatusLabel);
                  setSummary(v.summary);
                }
              }}
              className="rounded-xl border border-[#e4e6f0] bg-white px-3 py-2 text-xs font-bold"
            >
              {venues.map((v) => (
                <option key={v.slug} value={v.slug}>
                  {v.name} ({v.approvalStatus ?? "APPROVED"})
                </option>
              ))}
            </select>
          ) : null}
        </div>

        {loading ? (
          <div className="rounded-2xl border border-[#e4e6f0] bg-white p-8 text-sm text-[#5e6473]">
            Loading venue portal...
          </div>
        ) : error ? (
          <div className="rounded-3xl border border-[#dc2626] bg-white p-6">
            <h2 className="text-base font-extrabold text-[#dc2626]">Protected Venue Portal</h2>
            <p className="mt-1 text-sm text-[#5e6473]">{error}</p>
            <Link prefetch={false} href="/account" className="mt-4 inline-block rounded-xl bg-[#5b3df5] px-4 py-2 text-xs font-bold text-white">
              Sign in with a Venue Manager Account →
            </Link>
          </div>
        ) : activeVenue ? (
          <div className="space-y-6">
            {(() => {
              const venueEvents = events.filter((e) => e.venueSlug === activeVenue.slug);
              const venueEventIds = new Set(venueEvents.map((e) => e.id));
              const venueTickets = tickets.filter((t) => venueEventIds.has(t.eventId) && t.status !== "CANCELLED");
              const checkedInTickets = venueTickets.filter((t) => t.status === "USED").length;
              const venueRsvps = rsvps.filter((r) => venueEventIds.has(r.eventId) && (r.status === "CONFIRMED" || r.status === "CHECKED_IN"));
              const checkedInRsvps = venueRsvps.filter((r) => r.status === "CHECKED_IN").length;
              const venueSectionCapacity = activeVenue.sections.reduce((s, sec) => s + (sec.capacity ?? 250), 0);
              const utilizationPct = venueSectionCapacity > 0
                ? Math.min(100, Math.round(((venueTickets.length + venueRsvps.length) / venueSectionCapacity) * 100))
                : 0;
              return (
                <>
                  <div className="grid gap-3 sm:grid-cols-4" data-testid="venue-kpis">
                    <div className="rounded-2xl border border-[#e4e6f0] bg-white p-4">
                      <div className="text-[11px] font-bold uppercase text-[#5e6473]">Paid Tickets / Scanned</div>
                      <div className="mt-1 text-2xl font-extrabold text-[#111322]">
                        {venueTickets.length} / <span className="text-emerald-700">{checkedInTickets}</span>
                      </div>
                    </div>
                    <div className="rounded-2xl border border-[#e4e6f0] bg-white p-4">
                      <div className="text-[11px] font-bold uppercase text-[#5e6473]">Confirmed RSVPs / Checked In</div>
                      <div className="mt-1 text-2xl font-extrabold text-[#5b3df5]">
                        {venueRsvps.length} / {checkedInRsvps}
                      </div>
                    </div>
                    <div className="rounded-2xl border border-[#e4e6f0] bg-white p-4">
                      <div className="text-[11px] font-bold uppercase text-[#5e6473]">Capacity Utilisation</div>
                      <div className="mt-1 text-2xl font-extrabold text-[#111322]">
                        {utilizationPct}% ({venueSectionCapacity} seats)
                      </div>
                    </div>
                    <div className="flex flex-col justify-between rounded-2xl border border-[#e4e6f0] bg-white p-4">
                      <div className="text-[11px] font-bold uppercase text-[#5e6473]">Gate Operations</div>
                      <Link prefetch={false}
                        href="/staff"
                        className="mt-1 inline-flex items-center justify-center rounded-xl bg-[#5b3df5] px-3 py-2 text-xs font-bold text-white"
                      >
                        Open Live QR Scanner →
                      </Link>
                    </div>
                  </div>

                  <div className="grid gap-4 lg:grid-cols-2">
                    <BarTrendChart
                      title="Attendance & Bookings by Event"
                      subtitle="Booked revenue across scheduled events at this venue"
                      data={venueEvents.map((ev) => {
                        const rev = bookings
                          .filter((b) => b.eventId === ev.id)
                          .reduce((s, b) => s + b.totalInr, 0);
                        return { label: ev.title.slice(0, 14), value: rev };
                      })}
                      formatValue={(v) => formatInr(v)}
                    />
                    <HorizontalBreakdownChart
                      title="Section Capacity Allocation"
                      subtitle="Configured floor zones and capacities"
                      items={activeVenue.sections.map((sec) => ({
                        label: `${sec.name} (${sec.zoneLabel})`,
                        value: sec.capacity ?? 250
                      }))}
                    />
                  </div>
                </>
              );
            })()}

          <div className="grid gap-6 lg:grid-cols-12">
            <form onSubmit={handleSaveVenue} className="space-y-4 rounded-2xl border border-[#e4e6f0] bg-white p-5 lg:col-span-6">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-extrabold text-[#111319]">{activeVenue.name}</h2>
                <Link href={`/venues/${activeVenue.slug}`} className="text-xs font-bold text-[#5b3df5] underline">
                  Public Guide →
                </Link>
              </div>
              {notice ? <p className="rounded-xl bg-[#dcfce7] px-3 py-2 text-xs font-bold text-[#16a34a]">{notice}</p> : null}
              <label className="block text-xs font-bold text-[#5e6473]">
                Headline
                <input type="text" value={headline} onChange={(e) => setHeadline(e.target.value)} className="mt-1 w-full rounded-xl border border-[#e4e6f0] px-3 py-2 text-sm" />
              </label>
              <label className="block text-xs font-bold text-[#5e6473]">
                Operating Status Label
                <input type="text" value={openStatusLabel} onChange={(e) => setOpenStatusLabel(e.target.value)} className="mt-1 w-full rounded-xl border border-[#e4e6f0] px-3 py-2 text-sm" />
              </label>
              <label className="block text-xs font-bold text-[#5e6473]">
                Venue Summary
                <textarea rows={3} value={summary} onChange={(e) => setSummary(e.target.value)} className="mt-1 w-full rounded-xl border border-[#e4e6f0] px-3 py-2 text-sm" />
              </label>
              <button type="submit" className="rounded-xl bg-[#5b3df5] px-5 py-2.5 text-xs font-extrabold text-white">
                Save Venue Profile
              </button>
            </form>

            <div className="space-y-4 lg:col-span-6">
              <section className="rounded-2xl border border-[#e4e6f0] bg-white p-5">
                <h2 className="text-base font-extrabold text-[#111319]">Configured Sections ({activeVenue.sections.length})</h2>
                <div className="mt-3 space-y-2 text-xs">
                  {activeVenue.sections.map((sec) => (
                    <div key={sec.id} className="flex items-center justify-between rounded-xl bg-[#f6f7fb] px-3 py-2">
                      <div>
                        <span className="font-bold text-[#111319]">{sec.name}</span>
                        <span className="ml-2 text-[#5e6473]">{sec.zoneLabel}</span>
                      </div>
                      <span className="font-bold text-[#5b3df5]">Cap {sec.capacity ?? 250}</span>
                    </div>
                  ))}
                </div>
              </section>

              <section className="rounded-2xl border border-[#e4e6f0] bg-white p-5">
                <h2 className="text-base font-extrabold text-[#111319]">
                  Upcoming Calendar ({events.filter((e) => e.venueSlug === activeVenue.slug).length})
                </h2>
                <div className="mt-3 space-y-2 text-xs">
                  {events
                    .filter((e) => e.venueSlug === activeVenue.slug)
                    .map((evt) => (
                      <div key={evt.id} className="flex items-center justify-between rounded-xl border border-[#e4e6f0] px-3 py-2">
                        <div>
                          <div className="font-bold">{evt.title}</div>
                          <div className="text-[#5e6473]">{evt.dateLabel}</div>
                        </div>
                        <span className="font-bold">{evt.lifecycleStatus ?? "PUBLISHED"}</span>
                      </div>
                    ))}
                </div>
                <div className="mt-3 text-xs text-[#5e6473]">
                  Total venue bookings tracked: <strong>{bookings.length}</strong> (
                  {formatInr(bookings.reduce((s, b) => s + b.totalInr, 0))})
                </div>
              </section>

              <section className="rounded-2xl border border-[#e4e6f0] bg-white p-5">
                <h2 className="text-base font-extrabold text-[#111319]">
                  Venue Staff &amp; Recent Gate Check-Ins ({recentScans.length})
                </h2>
                <div className="mt-2 space-y-1.5 text-xs">
                  {invitations.map((inv) => (
                    <div key={inv.id} className="flex justify-between rounded-lg bg-[#f6f7fb] px-3 py-1.5">
                      <span>{inv.email} · {inv.role}</span>
                      <span className="font-bold text-[#5b3df5]">{inv.status}</span>
                    </div>
                  ))}
                  {invitations.length === 0 ? (
                    <p className="text-[#5e6473]">No staff invitations recorded for this venue.</p>
                  ) : null}
                </div>
              </section>
            </div>
          </div>
          </div>
        ) : null}
      </main>
    </div>
  );
}
