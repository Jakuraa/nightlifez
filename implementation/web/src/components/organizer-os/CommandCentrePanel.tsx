"use client";

import { formatInr, type Organization, type PulseEvent } from "@nightlifez/shared";
import type { OperationalAlert, OrganizerCommandCenterReport } from "@/lib/organizerAnalyticsService";

export function CommandCentrePanel({
  org,
  report,
  events,
  loading,
  error,
  onNavigate
}: {
  org: Organization;
  report: OrganizerCommandCenterReport | null;
  events: PulseEvent[];
  loading: boolean;
  error: string | null;
  onNavigate: (section: "events" | "ticket-ops" | "promoters" | "campaigns" | "crm" | "comms" | "analytics") => void;
}) {
  if (loading && !report) {
    return (
      <div className="rounded-2xl border border-[#e4e6f0] bg-white p-8 text-sm text-[#5e6473]">
        Computing real-time Organizer OS telemetry for {org.name}...
      </div>
    );
  }
  if (error) {
    return (
      <div className="rounded-2xl border border-[#dc2626] bg-white p-6 text-sm text-[#dc2626]">
        Failed to load Command Centre metrics: {error}
      </div>
    );
  }
  if (!report) return null;

  const k = report.kpis;
  const kpiCards: { label: string; value: string; hint: string; accent?: string }[] = [
    { label: "Total Gross Ticket Sales", value: formatInr(k.totalGrossTicketSalesInr), hint: "Confirmed pre-discount subtotal", accent: "text-[#5b3df5]" },
    { label: "Net Ticket Revenue", value: formatInr(k.netTicketRevenueInr), hint: "Subtotal - discounts - refunds", accent: "text-[#16a34a]" },
    { label: "Paid Bookings", value: String(k.paidBookingsCount), hint: "Confirmed payment status" },
    { label: "Tickets Sold", value: String(k.ticketsSoldCount), hint: "Units across paid bookings" },
    { label: "Remaining Inventory", value: String(k.remainingInventoryCount), hint: "Live remaining tier quota" },
    { label: "Average Order Value", value: formatInr(k.averageOrderValueInr), hint: "Net ticket value / paid orders" },
    { label: "Booking Conversion", value: `${k.bookingConversionRatePct}%`, hint: "Paid orders / funnel starts" },
    { label: "Promoter Revenue", value: formatInr(k.promoterAttributedRevenueInr), hint: "Affiliate / street / agency" },
    { label: "Influencer Revenue", value: formatInr(k.influencerAttributedRevenueInr), hint: "Creator-attributed net sales" },
    { label: "Coupon Sales", value: formatInr(k.couponGeneratedSalesInr), hint: "Paid orders using offer code" },
    { label: "Event Attendance %", value: `${k.eventAttendanceRatePct}%`, hint: "Checked-in / valid issued passes" },
    { label: "Check-In Count", value: String(k.checkInCount), hint: "Verified QR door scans" },
    { label: "No-Show Rate", value: `${k.noShowRatePct}%`, hint: "Unscanned passes vs window" },
    { label: "Refund Percentage", value: `${k.refundRatePct}%`, hint: "Refunded / settled bookings" },
    { label: "Pending UPI Verification", value: String(k.pendingPaymentVerificationCount), hint: "Claims needing bank verify", accent: k.pendingPaymentVerificationCount > 0 ? "text-[#d97706]" : undefined },
    { label: "Outstanding Commissions", value: formatInr(k.outstandingPromoterCommissionsInr), hint: "On-hold + payable promoter due" },
    { label: "Upcoming Events", value: String(k.upcomingEventsCount), hint: "Events before end timestamp" }
  ];

  return (
    <section className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {kpiCards.map((card) => (
          <div key={card.label} className="rounded-2xl border border-[#e4e6f0] bg-white p-4">
            <div className="text-[11px] font-bold uppercase tracking-wide text-[#5e6473]">{card.label}</div>
            <div className={`mt-1 text-xl font-extrabold ${card.accent ?? "text-[#111319]"}`}>{card.value}</div>
            <div className="mt-1 text-[11px] text-[#5e6473]">{card.hint}</div>
          </div>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-12">
        <div className="rounded-2xl border border-[#e4e6f0] bg-white p-5 lg:col-span-5">
          <h2 className="text-base font-extrabold text-[#111319]">Operational Alerts ({report.alerts.length})</h2>
          {report.alerts.length === 0 ? (
            <p className="mt-2 text-xs text-[#5e6473]">No active operational alerts right now.</p>
          ) : (
            <div className="mt-3 space-y-2">
              {report.alerts.map((al: OperationalAlert, idx: number) => (
                <div key={idx} className="flex items-start justify-between gap-2 rounded-xl bg-[#f6f7fb] p-3 text-xs">
                  <div>
                    <div className="font-extrabold text-[#111319]">
                      <span
                        className={`mr-1.5 inline-block rounded px-1.5 py-0.5 text-[10px] ${
                          al.severity === "HIGH"
                            ? "bg-[#fee2e2] text-[#dc2626]"
                            : "bg-[#fef3c7] text-[#d97706]"
                        }`}
                      >
                        {al.severity}
                      </span>
                      {al.title}
                    </div>
                    <p className="mt-0.5 text-[#5e6473]">{al.detail}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigate(al.targetSection)}
                    className="shrink-0 rounded-lg bg-[#111319] px-2.5 py-1 text-[11px] font-bold text-white"
                  >
                    Open
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-2xl border border-[#e4e6f0] bg-white p-5 lg:col-span-7">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-extrabold text-[#111319]">Upcoming Events &amp; Inventory Health</h2>
            <button
              type="button"
              onClick={() => onNavigate("events")}
              className="text-xs font-bold text-[#5b3df5] underline"
            >
              Manage Events →
            </button>
          </div>
          <div className="mt-3 space-y-2 text-xs">
            {events.length === 0 ? (
              <p className="text-[#5e6473]">No events in this organization yet.</p>
            ) : (
              events.map((evt) => {
                const er = report.eventReports.find((r) => r.eventId === evt.id);
                const remaining = er?.remainingQuota ?? evt.tiers.reduce((s, t) => s + t.remainingQuota, 0);
                const total = er?.totalCapacity ?? evt.tiers.reduce((s, t) => s + t.totalQuota, 0);
                return (
                  <div
                    key={evt.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#f6f7fb] px-3.5 py-2.5"
                  >
                    <div>
                      <div className="font-bold text-[#111319]">{evt.title}</div>
                      <div className="text-[#5e6473]">
                        {evt.dateLabel} · {evt.venueName}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span className="font-bold text-[#111319]">
                        {remaining}/{total} remaining ({er?.sellThroughPct ?? 0}% sold)
                      </span>
                      <span className="rounded-full bg-white px-2 py-0.5 font-bold text-[#16a34a]">
                        {er?.checkedInCount ?? 0} checked in
                      </span>
                      <span className="rounded-full bg-[#efeafe] px-2 py-0.5 font-bold text-[#5b3df5]">
                        {evt.lifecycleStatus ?? "PUBLISHED"}
                      </span>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
