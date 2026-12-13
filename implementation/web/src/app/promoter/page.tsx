"use client";

import Link from "next/link";
import QRCode from "qrcode";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  formatInr,
  type CampaignAsset,
  type Promoter,
  type PromoterPayout,
  type ReferralLink
} from "@nightlifez/shared";
import {
  HorizontalBreakdownChart,
  SvgAreaSeriesChart
} from "@/components/AnalyticsCharts";
import { PartnerHeader } from "@/components/PartnerHeader";

interface PortalPayload {
  promoters: Promoter[];
  assignedEvents: { id: string; slug: string; title: string; dateLabel: string; venueName: string; organizationId: string | null }[];
  links: ReferralLink[];
  assets: CampaignAsset[];
  coupons: { code: string; title: string; description: string; eventId?: string }[];
  payouts: PromoterPayout[];
  commissions: {
    id: string;
    eventId?: string;
    totalCommissionInr: number;
    reversedCommissionInr?: number;
    netCommissionInr?: number;
    baseCommissionInr: number;
    bonusCommissionInr: number;
    status: string;
    eligibleAt: string | null;
    createdAt: string;
  }[];
  /** Server-side aggregates over ALL of the promoter's commissions (the list above is the latest 200). */
  commissionSummary?: {
    total: number;
    truncated: boolean;
    byStatus: { status: string; count: number; netInr: number }[];
    byDay: { day: string; netInr: number }[];
  };
}

export default function PromoterSelfServicePortalPage() {
  const [data, setData] = useState<PortalPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [qrUrls, setQrUrls] = useState<Record<string, string>>({});
  const [supportMsg, setSupportMsg] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [eventFilter, setEventFilter] = useState("all");
  const [fromDate, setFromDate] = useState("");
  const [hasCampaigns, setHasCampaigns] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      // R2.5: a creator on a campaign is pointed to the creator portal (this page stays for older links).
      void fetch("/api/creator/portal", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((view: { creators?: { campaigns?: unknown[] }[] } | null) =>
          setHasCampaigns(Boolean(view?.creators?.some((c) => (c.campaigns?.length ?? 0) > 0)))
        )
        .catch(() => null);
      const res = await fetch("/api/promoter/portal");
      const json = await res.json();
      if (!res.ok) {
        setError(json?.error ?? "Creator portal sign-in required.");
        return;
      }
      setData(json);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const filteredCommissions = useMemo(() => {
    if (!data) return [];
    return data.commissions.filter((c) => {
      if (eventFilter !== "all" && c.eventId && c.eventId !== eventFilter) return false;
      if (fromDate && new Date(c.createdAt).toISOString().slice(0, 10) < fromDate) return false;
      return true;
    });
  }, [data, eventFilter, fromDate]);

  const unfiltered = eventFilter === "all" && !fromDate;

  const commissionTrendPoints = useMemo(() => {
    if (unfiltered && data?.commissionSummary) {
      return data.commissionSummary.byDay.map((d) => ({ label: d.day, value: d.netInr }));
    }
    const byDay = new Map<string, number>();
    for (const c of filteredCommissions) {
      const day = new Date(c.createdAt).toISOString().slice(0, 10);
      if (c.status !== "REVERSED") {
        byDay.set(day, (byDay.get(day) ?? 0) + (c.netCommissionInr ?? c.totalCommissionInr));
      }
    }
    return Array.from(byDay.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([label, value]) => ({ label, value }));
  }, [filteredCommissions, unfiltered, data]);

  const commissionByStatus = useMemo(() => {
    if (unfiltered && data?.commissionSummary) {
      return data.commissionSummary.byStatus.map((g) => ({ label: g.status, value: g.netInr }));
    }
    const groups = new Map<string, number>();
    for (const c of filteredCommissions) {
      groups.set(c.status, (groups.get(c.status) ?? 0) + (c.netCommissionInr ?? c.totalCommissionInr));
    }
    return Array.from(groups.entries()).map(([label, value]) => ({ label, value }));
  }, [filteredCommissions, unfiltered, data]);

  useEffect(() => {
    if (!data || typeof window === "undefined") return;
    const origin = window.location.origin;
    const generate = async () => {
      const next: Record<string, string> = {};
      for (const p of data.promoters) {
        const target = `${origin}/r/${encodeURIComponent(p.referralCode)}`;
        next[p.id] = await QRCode.toDataURL(target, { width: 160, margin: 1 });
      }
      setQrUrls(next);
    };
    void generate();
  }, [data]);

  async function handleSupport(e: React.FormEvent) {
    e.preventDefault();
    setNotice(null);
    const res = await fetch("/api/promoter/portal", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: supportMsg })
    });
    const json = await res.json();
    if (!res.ok) {
      setNotice(json?.error ?? "Could not submit message");
      return;
    }
    setSupportMsg("");
    setNotice("Assistance request delivered to organiser operations.");
  }

  return (
    <div className="min-h-screen pb-14">
      <PartnerHeader surfaceLabel="Creator Portal" />
      <main className="mx-auto max-w-6xl space-y-6 px-3 py-6 sm:px-6">
        <div>
          <span className="inline-block rounded-full bg-[#efeafe] px-3 py-1 text-[11px] font-bold text-[#5b3df5]">
            nightlifez Creator Portal
          </span>
          <h1 className="mt-1 text-2xl font-extrabold text-[#111319]">
            Referral Links, Performance &amp; Commission Earnings
          </h1>
          <p className="mt-1 text-xs text-[#5e6473]">
            Attendee personal contact information is privacy-protected and hidden from partner views.
          </p>
        </div>

        {hasCampaigns ? (
          <Link prefetch={false} href="/creator" data-testid="open-creator-portal" className="flex min-h-11 items-center justify-between rounded-2xl border border-[#5b3df5] bg-[#f4f1ff] px-4 py-3 text-sm font-bold text-[#5b3df5]">
            You are on a creator campaign: open your creator portal for your link, code and earnings <span aria-hidden>→</span>
          </Link>
        ) : null}

        {loading ? (
          <div className="rounded-2xl border border-[#e4e6f0] bg-white p-8 text-sm text-[#5e6473]">
            Loading partner workspace...
          </div>
        ) : error ? (
          <div className="rounded-3xl border border-[#dc2626] bg-white p-6">
            <h2 className="text-base font-extrabold text-[#dc2626]">Protected Partner Portal</h2>
            <p className="mt-1 text-sm text-[#5e6473]">{error}</p>
            <div className="mt-4 flex flex-wrap gap-2">
              <Link prefetch={false} href="/account" className="rounded-xl bg-[#5b3df5] px-4 py-2 text-xs font-bold text-white">
                Sign in with WhatsApp →
              </Link>
              <Link prefetch={false} href="/promoter/apply" className="rounded-xl border border-[#5b3df5] px-4 py-2 text-xs font-bold text-[#5b3df5]">
                Apply as a creator →
              </Link>
            </div>
          </div>
        ) : data ? (
          <>
            {notice ? <div className="rounded-xl bg-[#dcfce7] px-4 py-2.5 text-xs font-bold text-[#16a34a]">{notice}</div> : null}

            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {data.promoters.map((p) => (
                <div key={p.id} className="col-span-full grid gap-3 rounded-2xl border border-[#e4e6f0] bg-white p-5 sm:grid-cols-5">
                  <div className="sm:col-span-4 space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-base font-extrabold text-[#111319]">{p.name}</span>
                      <code className="rounded bg-[#efeafe] px-2 py-0.5 text-xs font-bold text-[#5b3df5]">/r/{p.referralCode}</code>
                      <span className="text-xs text-[#5e6473]">Terms: {p.commissionPercent}% + {formatInr(p.commissionFlatInr)} · Hold {p.holdDays ?? 7}d</span>
                    </div>
                    <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-5">
                      <div className="rounded-xl bg-[#f6f7fb] p-2.5"><div className="text-[#5e6473]">Clicks / Visitors</div><div className="font-extrabold">{p.clicks ?? 0} / {p.uniqueVisitors ?? 0}</div></div>
                      <div className="rounded-xl bg-[#f6f7fb] p-2.5"><div className="text-[#5e6473]">Paid Orders / Tkts</div><div className="font-extrabold">{p.referredBookings ?? 0} / {p.referredTickets ?? 0}</div></div>
                      <div className="rounded-xl bg-[#f6f7fb] p-2.5"><div className="text-[#5e6473]">Check-Ins</div><div className="font-extrabold text-[#16a34a]">{p.checkedInTickets ?? 0}</div></div>
                      <div className="rounded-xl bg-[#f6f7fb] p-2.5"><div className="text-[#5e6473]">Pending / Eligible</div><div className="font-extrabold text-[#d97706]">{formatInr(p.pendingCommissionInr ?? 0)} / {formatInr(p.availableCommissionInr ?? 0)}</div></div>
                      <div className="rounded-xl bg-[#f6f7fb] p-2.5"><div className="text-[#5e6473]">Paid Total</div><div className="font-extrabold text-[#5b3df5]">{formatInr(p.paidCommissionInr ?? 0)}</div></div>
                    </div>
                  </div>
                  <div className="flex flex-col items-center justify-center rounded-xl bg-[#f6f7fb] p-3">
                    {qrUrls[p.id] ? (
                      <>
                        <img src={qrUrls[p.id]} alt={`QR ${p.referralCode}`} className="h-24 w-24 rounded-lg" />
                        <a href={qrUrls[p.id]} download={`nightlifez-${p.referralCode}.png`} className="mt-1.5 text-[11px] font-bold text-[#5b3df5] underline">
                          Download QR PNG
                        </a>
                      </>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>

            <div className="grid gap-4 lg:grid-cols-2">
              <div className="rounded-2xl border border-[#e4e6f0] bg-white p-5 text-xs">
                <h2 className="text-base font-extrabold text-[#111319]">Assigned Events &amp; Links ({data.assignedEvents.length})</h2>
                <div className="mt-3 space-y-2">
                  {data.assignedEvents.map((e) => (
                    <div key={e.id} className="flex items-center justify-between rounded-xl bg-[#f6f7fb] p-3">
                      <div>
                        <div className="font-bold text-[#111319]">{e.title}</div>
                        <div className="text-[#5e6473]">{e.dateLabel} · {e.venueName}</div>
                      </div>
                      <Link href={`/events/${e.slug}`} className="font-bold text-[#5b3df5] underline">Open Event →</Link>
                    </div>
                  ))}
                  {data.links.map((l) => (
                    <div key={l.id} className="rounded-xl bg-[#efeafe]/60 p-3 font-bold text-[#5b3df5]">
                      /r/{l.vanitySlug || l.code} ({l.placementId ?? "direct"}) → {l.destinationPath}
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-2xl border border-[#e4e6f0] bg-white p-5 text-xs">
                <h2 className="text-base font-extrabold text-[#111319]">Coupons &amp; Marketing Asset Kit</h2>
                <div className="mt-3 space-y-2">
                  {data.coupons.map((c) => (
                    <div key={c.code} className="flex justify-between rounded-xl bg-[#f6f7fb] p-3">
                      <span><strong>{c.code}</strong> · {c.title}</span>
                      <span className="text-[#5e6473]">{c.description}</span>
                    </div>
                  ))}
                  {data.assets.map((a) => (
                    <div key={a.id} className="rounded-xl bg-[#f6f7fb] p-3">
                      <div className="font-bold text-[#111319]">{a.title}</div>
                      {a.copyText ? <p className="mt-1 text-[#5e6473]">{a.copyText}</p> : null}
                    </div>
                  ))}
                  {data.coupons.length === 0 && data.assets.length === 0 ? (
                    <p className="text-[#5e6473]">No coupons or marketing assets assigned yet.</p>
                  ) : null}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#e4e6f0] bg-white p-4 text-xs">
              <div className="font-bold text-[#111322]">Filter Creator Analytics</div>
              <div className="flex flex-wrap gap-2">
                <select
                  value={eventFilter}
                  onChange={(e) => setEventFilter(e.target.value)}
                  className="rounded-xl border border-[#e4e6f0] bg-white px-3 py-1.5 font-semibold"
                >
                  <option value="all">All Assigned Events</option>
                  {data.assignedEvents.map((ev) => (
                    <option key={ev.id} value={ev.id}>{ev.title}</option>
                  ))}
                </select>
                <input
                  type="date"
                  value={fromDate}
                  onChange={(e) => setFromDate(e.target.value)}
                  className="rounded-xl border border-[#e4e6f0] px-3 py-1.5"
                />
                {data.commissionSummary?.truncated && !unfiltered ? (
                  <span className="text-[11px] text-[#5e6473]">Filtered view covers your latest 200 commissions.</span>
                ) : null}
                {fromDate || eventFilter !== "all" ? (
                  <button
                    type="button"
                    onClick={() => {
                      setEventFilter("all");
                      setFromDate("");
                    }}
                    className="rounded-xl border border-[#e4e6f0] px-3 py-1.5 font-semibold text-[#5b3df5]"
                  >
                    Reset Filters
                  </button>
                ) : null}
              </div>
            </div>

            <div className="grid gap-4 lg:grid-cols-2">
              <SvgAreaSeriesChart
                title="Commission Earnings Trend"
                subtitle="Daily credited & pending affiliate commissions (excluding reversed)"
                points={commissionTrendPoints}
                formatValue={(v) => formatInr(v)}
              />
              <HorizontalBreakdownChart
                title="Commission Lifecycle Breakdown"
                subtitle="Held, Eligible, Paid, and Clipped/Reversed commission amounts"
                items={commissionByStatus}
                formatValue={(v) => formatInr(v)}
              />
            </div>

            <div className="grid gap-4 lg:grid-cols-2">
              <div className="rounded-2xl border border-[#e4e6f0] bg-white p-5 text-xs">
                <h2 className="text-base font-extrabold text-[#111319]">How Your Metrics Are Calculated</h2>
                <ul className="mt-2.5 space-y-1.5 text-[#5e6473]">
                  <li><strong>Clicks &amp; Unique Visitors:</strong> Tracked first-party via <code className="text-[#111322]">/r/code</code> touchpoints with 14-day attribution cookie.</li>
                  <li><strong>Paid Conversion Rate:</strong> Verified paid bookings ÷ unique referral visitors × 100.</li>
                  <li><strong>Net Eligible Commission:</strong> Gross ticket base minus discounts × commission rate + tier bonuses.</li>
                  <li><strong>Refund Clawback:</strong> Cancelled/refunded orders automatically transition held/pending commissions to <code className="text-[#111322]">REVERSED</code>.</li>
                </ul>
              </div>
              <div className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-xs text-amber-950">
                <h2 className="text-base font-extrabold">Instagram &amp; YouTube Disclosure Compliance</h2>
                <ul className="mt-2.5 space-y-1.5">
                  <li><strong>Instagram Stories &amp; Reels:</strong> Enable the Paid Partnership label and include <em>&quot;#Ad · Affiliate link with nightlifez&quot;</em> visibly in caption/overlay.</li>
                  <li><strong>YouTube Shorts &amp; Video Descriptions:</strong> Check YouTube Studio&apos;s <em>&quot;My video contains paid promotion&quot;</em> toggle and disclose commission in the first 3 lines of description.</li>
                  <li><strong>Authenticity:</strong> Never claim guaranteed complimentary access or misrepresent event capacity or refund policy.</li>
                </ul>
              </div>
            </div>

            <div className="grid gap-4 lg:grid-cols-2">
              <div className="rounded-2xl border border-[#e4e6f0] bg-white p-5 text-xs">
                <h2 className="text-base font-extrabold text-[#111319]">Commission Entries &amp; Payout History</h2>
                <div className="mt-3 space-y-1.5">
                  {filteredCommissions.slice(0, 10).map((c) => (
                    <div key={c.id} className="flex justify-between rounded-lg bg-[#f6f7fb] px-3 py-2">
                      <span>{c.status} · {new Date(c.createdAt).toLocaleDateString("en-IN")}</span>
                      <span className="font-bold text-[#111319]">{formatInr(c.totalCommissionInr)}</span>
                    </div>
                  ))}
                  {data.payouts.map((pay) => (
                    <div key={pay.id} className="flex justify-between rounded-lg bg-[#dcfce7]/50 px-3 py-2">
                      <span>Payout Ref: <strong>{pay.paymentRef}</strong></span>
                      <span className="font-bold text-[#16a34a]">{formatInr(pay.amountInr)}</span>
                    </div>
                  ))}
                </div>
              </div>

              <form onSubmit={handleSupport} className="space-y-2.5 rounded-2xl border border-[#e4e6f0] bg-white p-5 text-xs">
                <h2 className="text-base font-extrabold text-[#111319]">Request Assistance from Organizer</h2>
                <textarea rows={3} required minLength={5} value={supportMsg} onChange={(e) => setSupportMsg(e.target.value)} placeholder="Ask about custom commission terms, tracking links, or payouts..." className="w-full rounded-xl border border-[#e4e6f0] px-3 py-2" />
                <button type="submit" className="rounded-xl bg-[#111319] px-4 py-2 font-bold text-white">Send to Organizer Ops</button>
              </form>
            </div>
          </>
        ) : null}
      </main>
    </div>
  );
}
