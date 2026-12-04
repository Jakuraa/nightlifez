"use client";

import { useState } from "react";
import { formatInr } from "@nightlifez/shared";
import type { OrganizerCommandCenterReport } from "@/lib/organizerAnalyticsService";

export function AnalyticsReportsPanel({
  report
}: {
  report: OrganizerCommandCenterReport | null;
}) {
  const [subTab, setSubTab] = useState<"event" | "promoter" | "campaign" | "customer">("event");

  if (!report) {
    return (
      <div className="rounded-2xl border border-[#e4e6f0] bg-white p-6 text-xs text-[#5e6473]">
        Loading detailed analytics...
      </div>
    );
  }

  return (
    <section className="space-y-4">
      <div className="rounded-2xl border border-[#e4e6f0] bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-extrabold text-[#111319]">Revenue, Attribution &amp; Attendance Analytics</h2>
            <p className="mt-1 text-xs text-[#5e6473]">
              Gross Sales {formatInr(report.kpis.totalGrossTicketSalesInr)} − Discounts {formatInr(report.kpis.discountsTotalInr)} − Refunds {formatInr(report.kpis.refundedTotalInr)} = Net Ticket Revenue {formatInr(report.kpis.netTicketRevenueInr)} (Platform fees {formatInr(report.kpis.platformFeesTotalInr)} + GST {formatInr(report.kpis.gstTotalInr)} tracked separately).
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                ["event", "Event Reports"],
                ["promoter", "Promoter Reports"],
                ["campaign", "Campaign Reports"],
                ["customer", "Customer / CLV"]
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                onClick={() => setSubTab(k)}
                className={`rounded-full px-3 py-1 text-xs font-bold ${
                  subTab === k ? "bg-[#5b3df5] text-white" : "border border-[#e4e6f0] bg-[#f6f7fb] text-[#5e6473]"
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>
      </div>

      {subTab === "event" ? (
        <div className="space-y-3 rounded-2xl border border-[#e4e6f0] bg-white p-5 text-xs">
          <h3 className="text-sm font-extrabold text-[#111319]">Event &amp; Tier Sell-Through ({report.eventReports.length})</h3>
          {report.eventReports.map((er) => (
            <div key={er.eventId} className="rounded-xl bg-[#f6f7fb] p-3.5 space-y-2">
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
