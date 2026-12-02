"use client";

import { useEffect, useState } from "react";
import { formatInr } from "@nightlifez/shared";
import {
  BarTrendChart,
  HorizontalBreakdownChart,
  SvgAreaSeriesChart
} from "@/components/AnalyticsCharts";
import type { OrganizerCommandCenterReport } from "@/lib/organizerAnalyticsService";

export function AnalyticsReportsPanel({
  report: initialReport,
  organizationId
}: {
  report: OrganizerCommandCenterReport | null;
  organizationId?: string;
}) {
  const [subTab, setSubTab] = useState<"overview" | "event" | "promoter" | "campaign" | "customer">("overview");
  const [report, setReport] = useState<OrganizerCommandCenterReport | null>(initialReport);
  const [venueSlug, setVenueSlug] = useState("");
  const [promoterId, setPromoterId] = useState("");
  const [campaignId, setCampaignId] = useState("");
  const [couponCode, setCouponCode] = useState("");
  const [ticketCategory, setTicketCategory] = useState("");
  const [paymentStatus, setPaymentStatus] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setReport(initialReport);
  }, [initialReport]);

  async function applyFilters() {
    if (!organizationId) return;
    setLoading(true);
    try {
      const qs = new URLSearchParams({ organizationId });
      if (venueSlug) qs.set("venueSlug", venueSlug);
      if (promoterId) qs.set("promoterId", promoterId);
      if (campaignId) qs.set("campaignId", campaignId);
      if (couponCode) qs.set("couponCode", couponCode);
      if (ticketCategory) qs.set("ticketCategory", ticketCategory);
      if (paymentStatus) qs.set("paymentStatus", paymentStatus);
      if (fromDate) qs.set("from", fromDate);
      if (toDate) qs.set("to", toDate);
      const res = await fetch(`/api/organiser/analytics?${qs.toString()}`, { cache: "no-store" });
      if (res.ok) {
        setReport(await res.json());
      }
    } finally {
      setLoading(false);
    }
  }

  function clearFilters() {
    setVenueSlug("");
    setPromoterId("");
    setCampaignId("");
    setCouponCode("");
    setTicketCategory("");
    setPaymentStatus("");
    setFromDate("");
    setToDate("");
    setReport(initialReport);
  }

  function buildCsvHref(): string {
    const qs = new URLSearchParams({ organizationId: organizationId || "", format: "csv" });
    if (venueSlug) qs.set("venueSlug", venueSlug);
    if (promoterId) qs.set("promoterId", promoterId);
    if (campaignId) qs.set("campaignId", campaignId);
    if (couponCode) qs.set("couponCode", couponCode);
    if (ticketCategory) qs.set("ticketCategory", ticketCategory);
    if (paymentStatus) qs.set("paymentStatus", paymentStatus);
    if (fromDate) qs.set("from", fromDate);
    if (toDate) qs.set("to", toDate);
    return `/api/organiser/analytics?${qs.toString()}`;
  }

  if (!report) {
    return (
      <div className="rounded-2xl border border-[#e4e6f0] bg-white p-6 text-xs text-[#5e6473]">
        Loading analytics...
      </div>
    );
  }

  const opts = report.filterOptions;

  return (
    <section className="space-y-4" data-testid="organiser-analytics-panel">
      {/* Header + Sub-tabs + Export */}
      <div className="rounded-2xl border border-[#e4e6f0] bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-extrabold text-[#111319]">
              Revenue, Attribution, Attendance &amp; Retention Analytics
            </h2>
            <p className="mt-1 text-xs text-[#5e6473]">
              Gross Sales {formatInr(report.kpis.totalGrossTicketSalesInr)} − Discounts{" "}
              {formatInr(report.kpis.discountsTotalInr)} − Refunds{" "}
              {formatInr(report.kpis.refundedTotalInr)} = Net Ticket Revenue{" "}
              {formatInr(report.kpis.netTicketRevenueInr)} (Fees{" "}
              {formatInr(report.kpis.platformFeesTotalInr)} + GST{" "}
              {formatInr(report.kpis.gstTotalInr)})
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {organizationId ? (
              <a
                href={buildCsvHref()}
                data-testid="analytics-export-csv"
                className="rounded-full border border-[#5b3df5] bg-[#efeafe] px-3.5 py-1.5 text-xs font-bold text-[#5b3df5]"
              >
                Export Filtered CSV
              </a>
            ) : null}
          </div>
        </div>

        {/* Interactive Multi-Filter Bar */}
        {organizationId ? (
          <div className="mt-4 grid gap-2 border-t border-[#e4e6f0] pt-4 text-xs sm:grid-cols-4 lg:grid-cols-5">
            <select
              value={venueSlug}
              onChange={(e) => setVenueSlug(e.target.value)}
              aria-label="Filter by venue"
              className="rounded-xl border border-[#e4e6f0] bg-white px-2.5 py-1.5"
            >
              <option value="">All Venues</option>
              {opts.venues.map((v) => (
                <option key={v.slug} value={v.slug}>{v.name}</option>
              ))}
            </select>
            <select
              value={promoterId}
              onChange={(e) => setPromoterId(e.target.value)}
              aria-label="Filter by promoter"
              className="rounded-xl border border-[#e4e6f0] bg-white px-2.5 py-1.5"
            >
              <option value="">All Promoters / Creators</option>
              {opts.promoters.map((p) => (
                <option key={p.id} value={p.id}>{p.name} ({p.referralCode})</option>
              ))}
            </select>
            <select
              value={campaignId}
              onChange={(e) => setCampaignId(e.target.value)}
              aria-label="Filter by campaign"
              className="rounded-xl border border-[#e4e6f0] bg-white px-2.5 py-1.5"
            >
              <option value="">All Campaigns</option>
              {opts.campaigns.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
            <select
              value={couponCode}
              onChange={(e) => setCouponCode(e.target.value)}
              aria-label="Filter by coupon"
              className="rounded-xl border border-[#e4e6f0] bg-white px-2.5 py-1.5"
            >
              <option value="">All Coupons</option>
              {opts.coupons.map((code) => (
                <option key={code} value={code}>{code}</option>
              ))}
            </select>
            <select
              value={ticketCategory}
              onChange={(e) => setTicketCategory(e.target.value)}
              aria-label="Filter by ticket category"
              className="rounded-xl border border-[#e4e6f0] bg-white px-2.5 py-1.5"
            >
              <option value="">All Ticket Categories</option>
              {opts.tierCategories.map((cat) => (
                <option key={cat} value={cat}>{cat}</option>
              ))}
            </select>
            <select
              value={paymentStatus}
              onChange={(e) => setPaymentStatus(e.target.value)}
              aria-label="Filter by payment status"
              className="rounded-xl border border-[#e4e6f0] bg-white px-2.5 py-1.5"
            >
              <option value="">All Payment Statuses</option>
              <option value="CONFIRMED">Confirmed</option>
              <option value="PENDING">Pending</option>
              <option value="REFUNDED">Refunded</option>
              <option value="FAILED">Failed</option>
            </select>
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              aria-label="From date"
              className="rounded-xl border border-[#e4e6f0] px-2.5 py-1.5"
            />
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              aria-label="To date"
              className="rounded-xl border border-[#e4e6f0] px-2.5 py-1.5"
            />
            <div className="flex gap-1.5">
              <button
                type="button"
                disabled={loading}
                onClick={() => void applyFilters()}
                data-testid="analytics-apply-filters"
                className="flex-1 rounded-xl bg-[#5b3df5] px-3 py-1.5 font-bold text-white"
              >
                {loading ? "Loading..." : "Apply Filters"}
              </button>
              <button
                type="button"
                onClick={clearFilters}
                className="rounded-xl border border-[#e4e6f0] px-2.5 py-1.5 font-semibold"
              >
                Reset
              </button>
            </div>
          </div>
        ) : null}

        <div className="mt-4 flex flex-wrap gap-1.5">
          {(
            [
              ["overview", "All 15 Visual Charts"],
              ["event", "Event & Tier Tables"],
              ["promoter", "Promoter Leaderboard"],
              ["campaign", "Campaign ROMS"],
              ["customer", "Customer / CLV"]
            ] as const
          ).map(([k, lbl]) => (
            <button
              key={k}
              type="button"
              onClick={() => setSubTab(k)}
              className={`rounded-full px-3.5 py-1 text-xs font-bold ${
                subTab === k
                  ? "bg-[#5b3df5] text-white"
                  : "border border-[#e4e6f0] bg-[#f6f7fb] text-[#5e6473]"
              }`}
            >
              {lbl}
            </button>
          ))}
        </div>
      </div>

      {subTab === "overview" ? (
        <div className="space-y-4">
          {/* Settlement & Core KPI Summary */}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-2xl border border-[#e4e6f0] bg-white p-4">
              <div className="text-[11px] font-bold uppercase text-[#5e6473]">1. Net Proceeds</div>
              <div className="mt-1 text-2xl font-extrabold text-[#111322]">
                {formatInr(report.kpis.netTicketRevenueInr)}
              </div>
              <div className="text-[11px] text-[#5e6473]">
                {report.kpis.paidBookingsCount} paid bookings · AOV {formatInr(report.kpis.averageOrderValueInr)}
              </div>
            </div>
            <div className="rounded-2xl border border-[#e4e6f0] bg-white p-4">
              <div className="text-[11px] font-bold uppercase text-[#5e6473]">2. Check-In Attendance Rate</div>
              <div className="mt-1 text-2xl font-extrabold text-emerald-700">
                {report.kpis.eventAttendanceRatePct}%
              </div>
              <div className="text-[11px] text-[#5e6473]">
                {report.kpis.checkInCount} scanned · No-show {report.kpis.noShowRatePct}%
              </div>
            </div>
            <div className="rounded-2xl border border-[#e4e6f0] bg-white p-4">
              <div className="text-[11px] font-bold uppercase text-[#5e6473]">3. Exclusive Access Revenue</div>
              <div className="mt-1 text-2xl font-extrabold text-[#5b3df5]">
                {formatInr(report.exclusiveAccessSummary.revenueInr)}
              </div>
              <div className="text-[11px] text-[#5e6473]">
                {report.exclusiveAccessSummary.activeMemberships} active · {report.exclusiveAccessSummary.expiredMemberships} expired
              </div>
            </div>
            <div className="rounded-2xl border border-[#e4e6f0] bg-white p-4">
              <div className="text-[11px] font-bold uppercase text-[#5e6473]">4. Coupons &amp; Repeat Customers</div>
              <div className="mt-1 text-2xl font-extrabold text-[#111322]">
                {report.customerReports.repeatPurchaseRatePct}% repeat
              </div>
              <div className="text-[11px] text-[#5e6473]">
                Coupon sales {formatInr(report.kpis.couponGeneratedSalesInr)} · Avg CLV {formatInr(report.customerReports.averageClvInr)}
              </div>
            </div>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <SvgAreaSeriesChart
              title="5. Revenue Over Time"
              subtitle="Daily paid ticket revenue recorded from bookings"
              points={report.salesByDay.map((d) => ({ label: d.date, value: d.revenueInr }))}
              formatValue={(v) => formatInr(v)}
            />
            <BarTrendChart
              title="6. Sales by Event"
              subtitle="Net proceeds across active events"
              data={report.eventReports.map((e) => ({
                label: e.title.slice(0, 14),
                value: e.netProceedsInr,
                meta: `${e.ticketsSold} sold`
              }))}
              formatValue={(v) => formatInr(v)}
            />
            <HorizontalBreakdownChart
              title="7. Sales by Ticket Tier & Category"
              subtitle="Revenue breakdown across ticket categories"
              items={report.salesByTierCategory.map((t) => ({
                label: t.category,
                value: t.revenueInr,
                meta: `${t.ticketsSold} tickets`
              }))}
              formatValue={(v) => formatInr(v)}
            />
            <HorizontalBreakdownChart
              title="8. Visitor to Attendee Conversion Funnel"
              subtitle="Referral clicks -> Checkout starts -> Confirmed orders -> Checked-in guests"
              items={report.funnel.map((f) => ({ label: f.stage, value: f.count }))}
            />
            <HorizontalBreakdownChart
              title="9. RSVP vs Paid Ticket Attendance"
              subtitle="Confirmed & waitlisted free RSVPs compared with paid ticket holders"
              items={[
                { label: "RSVP Confirmed", value: report.rsvpSummary.confirmedCount },
                { label: "RSVP Checked In", value: report.rsvpSummary.checkedInCount },
                { label: "RSVP Waitlisted", value: report.rsvpSummary.waitlistedCount },
                { label: "Paid Tickets Issued", value: report.rsvpSummary.paidTicketsCount },
                { label: "Paid Tickets Checked In", value: report.rsvpSummary.paidCheckedInCount }
              ]}
              accentColor="#16a34a"
            />
            <BarTrendChart
              title="10. Hourly Sales Velocity"
              subtitle="Booking velocity by hour of day"
              data={report.salesByHour.map((h) => ({
                label: `${String(h.hour).padStart(2, "0")}:00`,
                value: h.revenueInr,
                meta: `${h.paidBookings} orders`
              }))}
              formatValue={(v) => formatInr(v)}
              color="#7c3aed"
            />
            <HorizontalBreakdownChart
              title="11. Promoter & Creator Performance"
              subtitle="Refund-adjusted revenue attributed per creator/promoter"
              items={report.promoterReports.map((p) => ({
                label: p.name,
                value: p.refundAdjustedRevenueInr,
                meta: `${p.paidBookings} paid · ${p.roiMultiple}x ROI`
              }))}
              formatValue={(v) => formatInr(v)}
            />
            <HorizontalBreakdownChart
              title="12. Commissions Ledger Status"
              subtitle="Pending vs Held Review vs Approved vs Paid vs Clipped/Reversed"
              items={[
                { label: "Pending Hold", value: report.commissionBreakdown.pendingInr },
                { label: "Held Fraud Review", value: report.commissionBreakdown.heldReviewInr },
                { label: "Approved Payable", value: report.commissionBreakdown.approvedInr },
                { label: "Paid Disbursed", value: report.commissionBreakdown.paidInr },
                { label: "Reversed (Refunded)", value: report.commissionBreakdown.reversedInr }
              ]}
              formatValue={(v) => formatInr(v)}
              accentColor="#d97706"
            />
            <BarTrendChart
              title="13. Refunds & Cancellation Trends"
              subtitle="Daily refunded and cancelled ticket volume"
              data={report.refundTrendsByDay.map((r) => ({
                label: r.date,
                value: r.refundedInr,
                meta: `${r.refundedCount} ref / ${r.cancelledCount} cancel`
              }))}
              formatValue={(v) => formatInr(v)}
              color="#dc2626"
            />
            <HorizontalBreakdownChart
              title="14. Capacity Utilisation by Event (%)"
              subtitle="Sell-through percentage across configured event quotas"
              items={report.eventReports.map((e) => ({
                label: e.title,
                value: e.sellThroughPct,
                meta: `${e.ticketsSold}/${e.totalCapacity}`
              }))}
              formatValue={(v) => `${v}%`}
            />
            <HorizontalBreakdownChart
              title="15. Venue & City Performance"
              subtitle="Paid revenue & check-in volume grouped by venue"
              items={report.venueReports.map((v) => ({
                label: v.venueName,
                value: v.revenueInr,
                meta: `${v.paidTickets} sold · ${v.checkedIn} checked in`
              }))}
              formatValue={(v) => formatInr(v)}
            />
            <HorizontalBreakdownChart
              title="Repeat vs New Attendees & Interests"
              subtitle="Customer segmentation across verified attendees"
              items={[
                { label: "New Attendees", value: report.customerReports.newCustomers },
                { label: "Returning Attendees", value: report.customerReports.returningCustomers },
                ...report.customerReports.categoryBreakdown.map((c) => ({
                  label: `Category: ${c.category}`,
                  value: c.count
                }))
              ]}
            />
          </div>
        </div>
      ) : null}

      {subTab === "event" ? (
        <div className="space-y-3 rounded-2xl border border-[#e4e6f0] bg-white p-5 text-xs">
          <h3 className="text-sm font-extrabold text-[#111319]">Event &amp; Tier Sell-Through ({report.eventReports.length})</h3>
          {report.eventReports.map((er) => (
            <div key={er.eventId} className="space-y-2 rounded-xl bg-[#f6f7fb] p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-extrabold text-[#111319]">{er.title}</span>
                <span>
                  Sold {er.ticketsSold}/{er.totalCapacity} ({er.sellThroughPct}%) · Checked In {er.checkedInCount}/{er.issuedTicketsCount} ({er.attendancePct}%) · Net {formatInr(er.netProceedsInr)}
                </span>
              </div>
              <div className="grid gap-1.5 sm:grid-cols-3">
                {er.tierBreakdown.map((tb) => (
                  <div key={tb.tierId} className="rounded-lg bg-white px-2.5 py-1.5">
                    <div className="font-bold text-[#111319]">{tb.name} ({formatInr(tb.priceInr)})</div>
                    <div className="text-[#5e6473]">{tb.sold} sold · {tb.remaining}/{tb.totalQuota} left · {formatInr(tb.revenueInr)}</div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      ) : null}

      {subTab === "promoter" ? (
        <div className="space-y-2 rounded-2xl border border-[#e4e6f0] bg-white p-5 text-xs">
          <h3 className="text-sm font-extrabold text-[#111319]">Promoter Performance &amp; ROI ({report.promoterReports.length})</h3>
          {report.promoterReports.length === 0 ? (
            <p className="text-[#5e6473]">No promoter attribution metrics recorded yet.</p>
          ) : (
            report.promoterReports.map((pr) => (
              <div key={pr.promoterId} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#f6f7fb] p-3">
                <div>
                  <span className="font-extrabold text-[#111319]">{pr.name}</span> ({pr.promoterType}) · <code>{pr.referralCode}</code>
                </div>
                <div className="flex flex-wrap gap-3">
                  <span>{pr.clicks} clicks · {pr.paidBookings} paid · {pr.checkedInTickets} scans ({pr.attendanceConversionPct}%)</span>
                  <span className="font-bold text-[#16a34a]">Rev {formatInr(pr.refundAdjustedRevenueInr)}</span>
                  <span className="font-bold text-[#5b3df5]">Comm {formatInr(pr.earnedCommissionInr)} ({pr.roiMultiple}x ROI)</span>
                </div>
              </div>
            ))
          )}
        </div>
      ) : null}

      {subTab === "campaign" ? (
        <div className="space-y-2 rounded-2xl border border-[#e4e6f0] bg-white p-5 text-xs">
          <h3 className="text-sm font-extrabold text-[#111319]">Campaign Conversion &amp; ROMS ({report.campaignReports.length})</h3>
          {report.campaignReports.length === 0 ? (
            <p className="text-[#5e6473]">No campaigns created yet.</p>
          ) : (
            report.campaignReports.map((cr) => (
              <div key={cr.campaignId} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#f6f7fb] p-3">
                <div>
                  <span className="font-extrabold text-[#111319]">{cr.name}</span> · {cr.attributionModel} ({cr.status})
                </div>
                <div className="flex flex-wrap gap-3">
                  <span>{cr.clicks} clicks · {cr.paidBookings} paid · {cr.couponRedemptions} coupons ({cr.conversionRatePct}%)</span>
                  <span className="font-bold text-[#16a34a]">Net Rev {formatInr(cr.refundAdjustedRevenueInr)}</span>
                  <span className="font-bold text-[#5b3df5]">ROMS {cr.romsPct}%</span>
                </div>
              </div>
            ))
          )}
        </div>
      ) : null}

      {subTab === "customer" ? (
        <div className="grid gap-3 rounded-2xl border border-[#e4e6f0] bg-white p-5 text-xs sm:grid-cols-4">
          <div className="rounded-xl bg-[#f6f7fb] p-3">
            <div className="text-[#5e6473]">Tracked Profiles</div>
            <div className="mt-1 text-xl font-extrabold text-[#111319]">{report.customerReports.totalProfiles}</div>
          </div>
          <div className="rounded-xl bg-[#f6f7fb] p-3">
            <div className="text-[#5e6473]">New vs Returning</div>
            <div className="mt-1 text-xl font-extrabold text-[#111319]">{report.customerReports.newCustomers} / {report.customerReports.returningCustomers}</div>
          </div>
          <div className="rounded-xl bg-[#f6f7fb] p-3">
            <div className="text-[#5e6473]">Repeat Purchase Rate</div>
            <div className="mt-1 text-xl font-extrabold text-[#16a34a]">{report.customerReports.repeatPurchaseRatePct}%</div>
          </div>
          <div className="rounded-xl bg-[#f6f7fb] p-3">
            <div className="text-[#5e6473]">Average Customer LTV</div>
            <div className="mt-1 text-xl font-extrabold text-[#5b3df5]">{formatInr(report.customerReports.averageClvInr)}</div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
