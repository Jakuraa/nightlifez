"use client";

import { useCallback, useEffect, useState } from "react";
import {
  formatInr,
  type CreatorApplication,
  type Organization,
  type Promoter,
  type PromoterCommissionRecord,
  type PromoterPayout,
  type PulseEvent
} from "@nightlifez/shared";

export function PromotersGrowthPanel({
  org,
  events,
  onUpdated
}: {
  org: Organization;
  events: PulseEvent[];
  onUpdated: (msg: string) => Promise<void>;
}) {
  const [promoters, setPromoters] = useState<Promoter[]>([]);
  const [applications, setApplications] = useState<CreatorApplication[]>([]);
  const [payouts, setPayouts] = useState<PromoterPayout[]>([]);
  const [commissions, setCommissions] = useState<PromoterCommissionRecord[]>([]);
  const [assignEventByPromoter, setAssignEventByPromoter] = useState<Record<string, string>>({});
  const [reviewRateByApp, setReviewRateByApp] = useState<Record<string, string>>({});
  // "" = all organisation events (promoter.event_id NULL). Previously approval
  // silently pinned the creator to events[0], so campaign bookings for any other
  // event were never attributed.
  const [reviewEventByApp, setReviewEventByApp] = useState<Record<string, string>>({});
  const [reviewBusyId, setReviewBusyId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [handle, setHandle] = useState("");
  const [promoterType, setPromoterType] = useState<NonNullable<Promoter["promoterType"]>>("INFLUENCER");
  const [code, setCode] = useState("");
  const [commissionMode, setCommissionMode] = useState<NonNullable<Promoter["commissionMode"]>>("PERCENTAGE");
  const [percent, setPercent] = useState("10");
  const [flatInr, setFlatInr] = useState("0");
  const [holdDays, setHoldDays] = useState("0");
  const [capInr, setCapInr] = useState("");
  const [eventId, setEventId] = useState("");
  const [agreementSummary, setAgreementSummary] = useState("");
  const [payoutTarget, setPayoutTarget] = useState<string | null>(null);
  const [payoutAmount, setPayoutAmount] = useState("");
  const [payoutRef, setPayoutRef] = useState("");
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [promRes, appRes] = await Promise.all([
      fetch(`/api/organiser/promoters?organizationId=${encodeURIComponent(org.id)}`),
      fetch(`/api/organiser/creators?organizationId=${encodeURIComponent(org.id)}`)
    ]);
    if (promRes.ok) {
      const data = await promRes.json();
      setPromoters(data.promoters ?? []);
      setPayouts(data.payouts ?? []);
      setCommissions(data.commissions ?? []);
    }
    if (appRes.ok) {
      const appData = await appRes.json();
      setApplications(appData.applications ?? []);
    }
  }, [org.id]);

  async function handleReviewCreator(
    applicationId: string,
    decision: "UNDER_REVIEW" | "APPROVED" | "REJECTED" | "SUSPENDED"
  ) {
    if (reviewBusyId) return;
    setError(null);
    setReviewBusyId(applicationId);
    try {
      const selectedEventId = reviewEventByApp[applicationId] ?? "";
      const res = await fetch("/api/organiser/creators", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          applicationId,
          organizationId: org.id,
          decision,
          commissionPercent: Number(reviewRateByApp[applicationId] ?? "10") || 10,
          eventIds: selectedEventId ? [selectedEventId] : []
        })
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json?.error ?? "Could not review creator application.");
        return;
      }
      await load();
      await onUpdated(`Creator application updated (${decision}).`);
    } catch {
      setError("Network error while reviewing the creator. Please retry.");
    } finally {
      setReviewBusyId(null);
    }
  }

  async function handlePromoterEventAssignment(
    promoterId: string,
    action: "ASSIGN" | "REMOVE",
    targetEventId: string
  ) {
    if (!targetEventId) return;
    const res = await fetch("/api/organiser/creators", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action,
        organizationId: org.id,
        promoterId,
        eventId: targetEventId
      })
    });
    if (res.ok) {
      await load();
      await onUpdated(
        action === "ASSIGN"
          ? "Promoter assigned to event."
          : "Promoter removed from event (historical commissions & analytics preserved)."
      );
    }
  }

  useEffect(() => {
    void load();
  }, [load]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const res = await fetch("/api/organiser/promoters", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        organizationId: org.id,
        eventId: eventId || null,
        promoterType,
        name,
        email,
        phone: phone || null,
        handle: handle || null,
        referralCode: code,
        commissionMode,
        commissionPercent: Number(percent) || 0,
        commissionFlatInr: Number(flatInr) || 0,
        holdDays: Number(holdDays) || 0,
        commissionCapInr: capInr ? Number(capInr) : null,
        agreementSummary: agreementSummary || null,
        status: "ACTIVE"
      })
    });
    const json = await res.json();
    if (!res.ok) {
      setError(json?.error ?? "Could not add partner");
      return;
    }
    setName("");
    setEmail("");
    setPhone("");
    setHandle("");
    setCode("");
    setAgreementSummary("");
    await load();
    await onUpdated(`Partner ${json.promoter.referralCode} added (${json.promoter.promoterType}).`);
  }

  async function handleApproveCommission(commissionId: string) {
    setError(null);
    const res = await fetch("/api/organiser/promoters", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ organizationId: org.id, commissionId })
    });
    const json = await res.json();
    if (!res.ok) {
      setError(json?.error ?? "Could not approve commission");
      return;
    }
    await load();
    await onUpdated(`Commission ${commissionId} approved as ELIGIBLE.`);
  }

  async function handlePayout(promoterId: string) {
    setError(null);
    const res = await fetch("/api/organiser/promoters", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        organizationId: org.id,
        promoterId,
        amountInr: Number(payoutAmount),
        paymentRef: payoutRef,
        idempotencyKey: `pay_${promoterId}_${payoutRef.trim()}`
      })
    });
    const json = await res.json();
    if (!res.ok) {
      setError(json?.error ?? "Could not record payout");
      return;
    }
    setPayoutTarget(null);
    setPayoutAmount("");
    setPayoutRef("");
    await load();
    await onUpdated("Promoter commission payout recorded & ledger updated.");
  }

  return (
    <section className="space-y-4">
      <div className="rounded-2xl border border-[#e4e6f0] bg-white p-5">
        <h2 className="text-base font-extrabold text-[#111319]">Promoters, Influencers &amp; Affiliate Partners</h2>
        <p className="mt-1 text-xs text-[#5e6473]">
          Commissions accrue strictly on verified real payments (never Demo Sandbox), snapshot agreement rates at purchase, and reverse automatically on refunds.
        </p>
        {error ? <p className="mt-2 rounded-lg bg-[#fee2e2] px-3 py-2 text-xs font-bold text-[#dc2626]">{error}</p> : null}
        <form onSubmit={handleCreate} className="mt-3 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
          <input type="text" required value={name} onChange={(e) => setName(e.target.value)} placeholder="Partner full name" className="rounded-xl border border-[#e4e6f0] px-3 py-2 text-xs" />
          <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Partner email" className="rounded-xl border border-[#e4e6f0] px-3 py-2 text-xs" />
          <input type="text" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Phone (+91...)" className="rounded-xl border border-[#e4e6f0] px-3 py-2 text-xs" />
          <select value={promoterType} onChange={(e) => setPromoterType(e.target.value as NonNullable<Promoter["promoterType"]>)} className="rounded-xl border border-[#e4e6f0] bg-white px-3 py-2 text-xs font-bold">
            <option value="INFLUENCER">Influencer / Creator</option>
            <option value="INDEPENDENT">Independent Promoter</option>
            <option value="AFFILIATE">Affiliate Partner</option>
            <option value="CAMPUS_AMBASSADOR">Campus Ambassador</option>
            <option value="VENUE_PARTNER">Venue Partner</option>
            <option value="AGENCY">Agency Partner</option>
          </select>
          <input type="text" required value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="Code (e.g. KARAN10)" className="rounded-xl border border-[#e4e6f0] px-3 py-2 text-xs" />
          <select value={commissionMode} onChange={(e) => setCommissionMode(e.target.value as NonNullable<Promoter["commissionMode"]>)} className="rounded-xl border border-[#e4e6f0] bg-white px-3 py-2 text-xs font-bold">
            <option value="PERCENTAGE">Percentage %</option>
            <option value="FLAT">Flat Fee INR</option>
            <option value="HYBRID">Hybrid (Flat + %)</option>
          </select>
          <input type="number" min={0} max={100} value={percent} onChange={(e) => setPercent(e.target.value)} placeholder="Commission %" className="rounded-xl border border-[#e4e6f0] px-3 py-2 text-xs" />
          <input type="number" min={0} value={flatInr} onChange={(e) => setFlatInr(e.target.value)} placeholder="Flat fee INR" className="rounded-xl border border-[#e4e6f0] px-3 py-2 text-xs" />
          <input type="number" min={0} max={90} value={holdDays} onChange={(e) => setHoldDays(e.target.value)} placeholder="Hold days (0 = instant)" className="rounded-xl border border-[#e4e6f0] px-3 py-2 text-xs" />
          <input type="number" min={0} value={capInr} onChange={(e) => setCapInr(e.target.value)} placeholder="Commission cap INR (opt)" className="rounded-xl border border-[#e4e6f0] px-3 py-2 text-xs" />
          <select value={eventId} onChange={(e) => setEventId(e.target.value)} className="rounded-xl border border-[#e4e6f0] bg-white px-3 py-2 text-xs font-bold">
            <option value="">All Org Events</option>
            {events.map((ev) => (
              <option key={ev.id} value={ev.id}>{ev.title}</option>
            ))}
          </select>
          <button type="submit" className="rounded-xl bg-[#5b3df5] px-4 py-2 text-xs font-bold text-white">
            Add Partner
          </button>
        </form>
      </div>

      <div className="rounded-2xl border border-[#e4e6f0] bg-white p-5">
        <h3 className="text-sm font-extrabold text-[#111319]">
          Creator Self-Onboarding Applications ({applications.length})
        </h3>
        <div className="mt-3 space-y-2.5 text-xs">
          {applications.length === 0 ? (
            <p className="text-[#5e6473]">No creator applications awaiting review.</p>
          ) : (
            applications.map((app) => (
              <div
                key={app.id}
                data-testid={`creator-app-row-${app.id}`}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#e4e6f0] bg-[#f7f6fc] p-3"
              >
                <div>
                  <div className="font-extrabold text-[#111322]">
                    {app.displayName} · {app.phone}
                    <span className="ml-2 rounded-full bg-white px-2 py-0.5 text-[10px] font-bold text-[#5b3df5]">
                      {app.status}
                    </span>
                  </div>
                  <div className="text-[#5e6473]">
                    {app.primaryPlatform} · {app.followerCount.toLocaleString("en-IN")} followers · {app.avgViews.toLocaleString("en-IN")} avg views
                    {app.instagramUrl ? ` · IG: ${app.instagramUrl}` : ""}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <input
                    type="number"
                    min={0}
                    max={50}
                    value={reviewRateByApp[app.id] ?? "10"}
                    onChange={(e) => setReviewRateByApp((prev) => ({ ...prev, [app.id]: e.target.value }))}
                    placeholder="%"
                    aria-label="Commission percent"
                    className="w-16 rounded-lg border border-[#e4e6f0] bg-white px-2 py-1 text-xs"
                  />
                  {app.status !== "APPROVED" ? (
                    <select
                      value={reviewEventByApp[app.id] ?? ""}
                      onChange={(e) => setReviewEventByApp((prev) => ({ ...prev, [app.id]: e.target.value }))}
                      aria-label="Attribute this creator to"
                      className="max-w-[11rem] rounded-lg border border-[#e4e6f0] bg-white px-2 py-1 text-xs"
                    >
                      <option value="">All events</option>
                      {events.map((evt) => (
                        <option key={evt.id} value={evt.id}>
                          {evt.title}
                        </option>
                      ))}
                    </select>
                  ) : null}
                  {app.status !== "APPROVED" ? (
                    <button
                      type="button"
                      onClick={() => void handleReviewCreator(app.id, "APPROVED")}
                      disabled={reviewBusyId !== null}
                      className="rounded-lg bg-emerald-600 px-2.5 py-1 font-bold text-white disabled:opacity-50"
                    >
                      {reviewBusyId === app.id ? "Saving…" : "Approve"}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handleReviewCreator(app.id, "SUSPENDED")}
                      disabled={reviewBusyId !== null}
                      className="rounded-lg bg-amber-600 px-2.5 py-1 font-bold text-white disabled:opacity-50"
                    >
                      Suspend
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleReviewCreator(app.id, "REJECTED")}
                    disabled={reviewBusyId !== null}
                    className="rounded-lg border border-red-200 bg-white px-2.5 py-1 font-bold text-red-700 disabled:opacity-50"
                  >
                    Reject
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      <div className="rounded-2xl border border-[#e4e6f0] bg-white p-5">
        <h3 className="text-sm font-extrabold text-[#111319]">Partner Leaderboard &amp; Balances ({promoters.length})</h3>
        <div className="mt-3 space-y-2.5 text-xs">
          {promoters.length === 0 ? (
            <p className="text-[#5e6473]">No partners added yet.</p>
          ) : (
            promoters.map((p) => (
              <div key={p.id} className="rounded-xl bg-[#f6f7fb] p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-extrabold text-[#111319]">{p.name}</span>{" "}
                    <span className="rounded bg-white px-1.5 py-0.5 text-[10px] font-bold text-[#5e6473]">{p.promoterType ?? "INDEPENDENT"}</span>{" "}
                    <code className="rounded bg-white px-1.5 py-0.5 font-bold text-[#5b3df5]">/r/{p.referralCode}</code>{" "}
                    <span className="text-[#5e6473]">
                      ({p.commissionMode ?? "PERCENTAGE"}: {p.commissionPercent}% + {formatInr(p.commissionFlatInr)})
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
                    <span>{p.clicks ?? 0} clicks · {p.referredBookings ?? 0} paid ({formatInr(p.referredRevenueInr ?? 0)})</span>
                    <span className="font-bold text-[#16a34a]">Earned: {formatInr(p.earnedCommissionInr ?? 0)}</span>
                    <span className="font-bold text-[#d97706]">Available: {formatInr(p.availableCommissionInr ?? 0)}</span>
                    <span className="text-[#5e6473]">Paid: {formatInr(p.paidCommissionInr ?? 0)}</span>
                    <button
                      type="button"
                      onClick={() => setPayoutTarget(payoutTarget === p.id ? null : p.id)}
                      className="rounded-lg bg-[#111319] px-2.5 py-1 font-bold text-white"
                    >
                      Record Payout
                    </button>
                  </div>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-[#e4e6f0] pt-2">
                  <select
                    value={assignEventByPromoter[p.id] ?? events[0]?.id ?? ""}
                    onChange={(e) => setAssignEventByPromoter((prev) => ({ ...prev, [p.id]: e.target.value }))}
                    className="rounded-lg border border-[#e4e6f0] bg-white px-2 py-1 text-xs"
                  >
                    {events.map((ev) => (
                      <option key={ev.id} value={ev.id}>{ev.title}</option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() =>
                      void handlePromoterEventAssignment(
                        p.id,
                        "ASSIGN",
                        assignEventByPromoter[p.id] ?? events[0]?.id ?? ""
                      )
                    }
                    className="rounded-lg bg-[#5b3df5] px-2.5 py-1 text-[11px] font-bold text-white"
                  >
                    Assign Event
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void handlePromoterEventAssignment(
                        p.id,
                        "REMOVE",
                        assignEventByPromoter[p.id] ?? events[0]?.id ?? ""
                      )
                    }
                    className="rounded-lg border border-red-200 bg-white px-2.5 py-1 text-[11px] font-bold text-red-700"
                  >
                    Remove (Keep History)
                  </button>
                </div>
                {payoutTarget === p.id ? (
                  <div className="mt-2 flex flex-wrap gap-2 border-t border-[#e4e6f0] pt-2">
                    <input type="number" value={payoutAmount} onChange={(e) => setPayoutAmount(e.target.value)} placeholder="Amount INR" className="rounded-lg border border-[#e4e6f0] bg-white px-2.5 py-1 text-xs" />
                    <input type="text" value={payoutRef} onChange={(e) => setPayoutRef(e.target.value)} placeholder="UPI / Bank Payout Ref" className="flex-1 rounded-lg border border-[#e4e6f0] bg-white px-2.5 py-1 text-xs" />
                    <button type="button" onClick={() => void handlePayout(p.id)} className="rounded-lg bg-[#16a34a] px-3 py-1 font-bold text-white">Save Payout</button>
                  </div>
                ) : null}
              </div>
            ))
          )}
        </div>
      </div>

      {commissions.length > 0 ? (
        <div className="rounded-2xl border border-[#e4e6f0] bg-white p-5">
          <h3 className="text-sm font-extrabold text-[#111319]">Commission Ledger &amp; Fraud Review Queue ({commissions.length})</h3>
          <div className="mt-3 space-y-2 text-xs">
            {commissions.slice(0, 20).map((c) => (
              <div key={c.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#f6f7fb] p-3">
                <div>
                  <span className="font-bold text-[#111319]">Booking {c.bookingId}</span> ·{" "}
                  <span>Eligible net {formatInr(c.netEligibleInr)}</span> ·{" "}
                  <span className="font-extrabold text-[#5b3df5]">Commission {formatInr(c.totalCommissionInr)}</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                    c.status === "HELD_REVIEW" ? "bg-[#fee2e2] text-[#dc2626]" :
                    c.status === "REVERSED" ? "bg-[#f3f4f6] text-[#5e6473]" :
                    c.status === "PAID" || c.status === "ELIGIBLE" ? "bg-[#dcfce7] text-[#16a34a]" :
                    "bg-[#fef3c7] text-[#d97706]"
                  }`}>
                    {c.status}
                  </span>
                  {(c.status === "ON_HOLD" || c.status === "HELD_REVIEW") ? (
                    <button
                      type="button"
                      onClick={() => void handleApproveCommission(c.id)}
                      className="rounded-lg bg-[#5b3df5] px-2.5 py-1 text-[11px] font-bold text-white"
                    >
                      Approve Eligible
                    </button>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {payouts.length > 0 ? (
        <div className="rounded-2xl border border-[#e4e6f0] bg-white p-5 text-xs">
          <h3 className="text-sm font-extrabold text-[#111319]">Disbursed Promoter Payouts ({payouts.length})</h3>
          <div className="mt-2 space-y-1.5">
            {payouts.slice(0, 10).map((pay) => (
              <div key={pay.id} className="flex justify-between rounded-lg bg-[#f6f7fb] px-3 py-2">
                <span>Ref: <strong>{pay.paymentRef}</strong> · Promoter {pay.promoterId}</span>
                <span className="font-bold text-[#16a34a]">{formatInr(pay.amountInr)}</span>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </section>
  );
}
