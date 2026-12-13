"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { formatInr } from "@nightlifez/shared";
import { PartnerHeader } from "@/components/PartnerHeader";

type CommissionTotals = { earned: number; held: number; payable: number; paid: number; reversed: number; review: number; pendingEstimateInr: number };
type Kpis = {
  clicks: number | null;
  uniqueVisitors: number | null;
  checkoutsStarted: number | null;
  verifiedSales: number;
  ticketsSold: number;
  grossAttributedInr: number;
  pendingSales: number;
  commission: CommissionTotals;
};
type Campaign = {
  id: string;
  name: string;
  state: "active" | "upcoming" | "ended" | "paused";
  startsAt: string;
  endsAt: string;
  linkUrl: string | null;
  brief: string | null;
  discount: string;
  commission: string;
  assets: Array<{ title: string; type: string; url: string | null; copyText: string | null }>;
  events: Array<{ title: string; startsAt: string }>;
  kpis: Kpis;
};
type Creator = {
  promoterId: string;
  organizationName: string;
  name: string;
  handle: string | null;
  code: string;
  status: "active";
  firstRun: boolean;
  primaryLinkUrl: string | null;
  kpis: Kpis;
  payableBalanceInr: number;
  paidThisFyInr: number;
  campaigns: Campaign[];
  recentSales: Array<{ ref: string; buyer: string; eventTitle: string; tickets: number; amountInr: number; source: string; state: string; commissionInr: number | null; createdAt: string }>;
  payouts: Array<{ amountInr: number; utr: string; upiId: string | null; paidOn: string }>;
};

const STATE_LABEL: Record<string, { label: string; cls: string; help: string }> = {
  pending: { label: "Pending", cls: "bg-[#f1f5f9] text-[#475569]", help: "Waiting for the organiser to verify the payment" },
  earned: { label: "Earned", cls: "bg-[#e0e7ff] text-[#3730a3]", help: "Payment verified; the event has not ended yet" },
  held: { label: "Held", cls: "bg-[#fef3c7] text-[#92400e]", help: "Inside the refund window after the event" },
  review: { label: "In review", cls: "bg-[#fee2e2] text-[#b91c1c]", help: "The organiser is checking this sale" },
  payable: { label: "Payable", cls: "bg-[#dcfce7] text-[#166534]", help: "Ready for the organiser to pay you" },
  paid: { label: "Paid", cls: "bg-[#166534] text-white", help: "Paid to you" },
  reversed: { label: "Reversed", cls: "bg-[#e5e7eb] text-[#374151] line-through", help: "Refunded or cancelled: no commission" }
};

const CAMPAIGN_STATE: Record<Campaign["state"], string> = { active: "Active", upcoming: "Starts soon", ended: "Ended", paused: "Paused" };

const fmtDate = (iso: string) => new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });

/** A KPI tile. `null` means no data (shown as an em dash with a reason), never 0. */
function Kpi({ label, value, inr = false, hint }: { label: string; value: number | null; inr?: boolean; hint?: string }) {
  return (
    <div className="rounded-xl border border-[#eef0f6] bg-white p-3">
      <dt className="text-xs font-bold text-[#5e6473]">{label}</dt>
      <dd className="mt-1 text-lg font-extrabold text-[#111319]" title={value === null ? hint ?? "No data yet" : undefined}>
        {value === null ? <span aria-label="no data">—</span> : inr ? formatInr(value) : value.toLocaleString("en-IN")}
      </dd>
      {value === null ? <p className="text-[11px] text-[#5e6473]">{hint ?? "No data yet"}</p> : null}
    </div>
  );
}

function CopyRow({ label, value, share }: { label: string; value: string; share?: string }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      const el = document.createElement("textarea");
      el.value = value;
      document.body.appendChild(el);
      el.select();
      document.execCommand("copy");
      el.remove();
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }
  return (
    <div className="space-y-2">
      <p className="text-xs font-bold text-[#5e6473]">{label}</p>
      <p className="break-all rounded-xl bg-[#f4f1ff] px-3 py-3 font-mono text-sm font-bold text-[#111319]" data-testid={`copy-${label.toLowerCase().replace(/\W+/g, "-")}`}>{value}</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => void copy()} className="min-h-11 flex-1 rounded-xl bg-[#5b3df5] px-4 text-sm font-bold text-white">
          {copied ? "Copied" : `Copy ${label.toLowerCase()}`}
        </button>
        {share ? (
          <a href={`https://wa.me/?text=${encodeURIComponent(share)}`} target="_blank" rel="noopener noreferrer" className="flex min-h-11 flex-1 items-center justify-center rounded-xl border border-[#25d366] px-4 text-sm font-bold text-[#128c7e]">
            Share on WhatsApp
          </a>
        ) : null}
      </div>
    </div>
  );
}

function CommissionStrip({ k }: { k: Kpis }) {
  return (
    <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
      <Kpi label="Pending (estimate)" value={k.commission.pendingEstimateInr} inr />
      <Kpi label="Earned" value={k.commission.earned} inr />
      <Kpi label="Held (refund window)" value={k.commission.held} inr />
      <Kpi label="Payable" value={k.commission.payable} inr />
      <Kpi label="Paid" value={k.commission.paid} inr />
      <Kpi label="Reversed" value={k.commission.reversed} inr />
    </dl>
  );
}

function SalesKpis({ k }: { k: Kpis }) {
  const noLink = "No link yet";
  return (
    <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
      <Kpi label="Link clicks" value={k.clicks} hint={noLink} />
      <Kpi label="Unique visitors" value={k.uniqueVisitors} hint={noLink} />
      <Kpi label="Checkouts started" value={k.checkoutsStarted} hint={noLink} />
      <Kpi label="Verified sales" value={k.verifiedSales} />
      <Kpi label="Tickets sold" value={k.ticketsSold} />
      <Kpi label="Gross attributed" value={k.grossAttributedInr} inr />
    </dl>
  );
}

function FirstRun({ c, onDone }: { c: Creator; onDone: () => void }) {
  const camp = c.campaigns.find((x) => x.state === "active") ?? c.campaigns[0];
  const link = camp?.linkUrl ?? c.primaryLinkUrl;
  return (
    <section className="space-y-4 rounded-3xl border border-[#5b3df5] bg-white p-4 sm:p-6" aria-label="Welcome">
      <h1 className="text-xl font-extrabold text-[#111319]">Welcome, {c.name.split(/\s+/)[0]}. You can start sharing now.</h1>
      <p className="text-sm text-[#5e6473]">
        {c.organizationName} added you{camp ? <> to <b>{camp.name}</b></> : null}. Every ticket bought through your link or with your code counts for you once the organiser verifies the payment.
      </p>
      {link ? <CopyRow label="Your link" value={link} share={`${camp?.name ?? "Get tickets"}: ${link}`} /> : null}
      <CopyRow label="Your code" value={c.code} share={`Use my code ${c.code} at checkout${link ? `: ${link}` : ""}`} />
      {camp ? (
        <div className="space-y-1 rounded-xl bg-[#f8f9fc] p-3 text-sm">
          <p><b>You earn:</b> {camp.commission}</p>
          <p><b>Buyers get:</b> {camp.discount}</p>
          {camp.brief ? <p className="whitespace-pre-line"><b>Brief:</b> {camp.brief}</p> : null}
        </div>
      ) : null}
      <button type="button" onClick={onDone} className="min-h-11 w-full rounded-xl bg-[#111319] px-4 text-sm font-bold text-white sm:w-auto">
        Go to my dashboard
      </button>
    </section>
  );
}

export default function CreatorPortalPage() {
  const [creators, setCreators] = useState<Creator[] | null>(null);
  const [error, setError] = useState<{ message: string; suspended: boolean; status: number } | null>(null);
  const [firstRunDismissed, setFirstRunDismissed] = useState(false);
  const [active, setActive] = useState(0);

  const load = useCallback(async () => {
    const res = await fetch("/api/creator/portal", { cache: "no-store" });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError({ message: json?.error ?? "Could not load your portal", suspended: json?.creatorStatus === "suspended", status: res.status });
      return;
    }
    setCreators(json.creators ?? []);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function finishFirstRun() {
    setFirstRunDismissed(true);
    await fetch("/api/creator/portal", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "ONBOARDED" }) }).catch(() => null);
  }

  const c = creators?.[active] ?? null;

  return (
    <main className="min-h-screen bg-[#f6f7fb] pb-24">
      <PartnerHeader surfaceLabel="Creator Portal" />
      <div className="mx-auto max-w-5xl space-y-4 px-3 py-4 sm:px-6">
        {error ? (
          <section className="rounded-3xl border border-[#e4e6f0] bg-white p-5" role="alert">
            <h1 className="text-lg font-extrabold text-[#111319]">{error.suspended ? "Your creator access is paused" : "Creator portal"}</h1>
            <p className="mt-1 text-sm text-[#5e6473]">{error.message}</p>
            {error.status === 401 ? (
              <Link prefetch={false} href="/account" className="mt-3 inline-flex min-h-11 items-center rounded-xl bg-[#5b3df5] px-4 text-sm font-bold text-white">Sign in with WhatsApp</Link>
            ) : !error.suspended ? (
              <Link prefetch={false} href="/promoter/apply" className="mt-3 inline-flex min-h-11 items-center rounded-xl border border-[#5b3df5] px-4 text-sm font-bold text-[#5b3df5]">Apply as a creator</Link>
            ) : null}
          </section>
        ) : creators === null ? (
          <p className="rounded-2xl bg-white p-5 text-sm text-[#5e6473]">Loading your portal…</p>
        ) : !c ? (
          <p className="rounded-2xl bg-white p-5 text-sm text-[#5e6473]">No creator profile yet.</p>
        ) : c.firstRun && !firstRunDismissed ? (
          <FirstRun c={c} onDone={() => void finishFirstRun()} />
        ) : (
          <>
            {creators.length > 1 ? (
              <div className="flex gap-2 overflow-x-auto" role="tablist" aria-label="Organisers">
                {creators.map((x, i) => (
                  <button key={x.promoterId} role="tab" aria-selected={i === active} onClick={() => setActive(i)} className={`min-h-11 shrink-0 rounded-xl px-4 text-sm font-bold ${i === active ? "bg-[#111319] text-white" : "bg-white text-[#111319]"}`}>
                    {x.organizationName}
                  </button>
                ))}
              </div>
            ) : null}

            <section className="space-y-3 rounded-3xl border border-[#e4e6f0] bg-white p-4 sm:p-6" aria-label="Your link and code">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h1 className="text-lg font-extrabold text-[#111319]">{c.name}{c.handle ? <span className="ml-2 text-[#5b3df5]">@{c.handle}</span> : null}</h1>
                <span className="rounded-full bg-[#dcfce7] px-3 py-1 text-xs font-bold text-[#166534]">Active · {c.organizationName}</span>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                {c.primaryLinkUrl ? <CopyRow label="Your link" value={c.primaryLinkUrl} share={c.primaryLinkUrl} /> : <p className="text-sm text-[#5e6473]">No link yet: the organiser has not added you to a campaign.</p>}
                <CopyRow label="Your code" value={c.code} share={`Use my code ${c.code} at checkout${c.primaryLinkUrl ? `: ${c.primaryLinkUrl}` : ""}`} />
              </div>
              <p className="text-xs text-[#5e6473]">For Instagram, paste your link in your bio or a story link sticker. A code typed at checkout counts even without the link.</p>
            </section>

            <section className="space-y-3 rounded-3xl border border-[#e4e6f0] bg-white p-4 sm:p-6" aria-label="Your earnings">
              <div className="flex flex-wrap items-end justify-between gap-2">
                <h2 className="text-base font-extrabold text-[#111319]">Your earnings</h2>
                <p className="text-sm">Payable now: <b className="text-[#166534]" data-testid="payable-balance">{formatInr(c.payableBalanceInr)}</b> · Paid this financial year: <b>{formatInr(c.paidThisFyInr)}</b></p>
              </div>
              <CommissionStrip k={c.kpis} />
              <p className="text-xs text-[#5e6473]">Pending = waiting for the organiser to verify payment. Earned = verified. Held = inside the refund window after the event. Payable = ready to be paid. The organiser pays you by UPI.</p>
            </section>

            <section className="space-y-3 rounded-3xl border border-[#e4e6f0] bg-white p-4 sm:p-6" aria-label="Your sales">
              <h2 className="text-base font-extrabold text-[#111319]">Your sales</h2>
              <SalesKpis k={c.kpis} />
              {c.kpis.pendingSales ? <p className="text-xs text-[#5e6473]">{c.kpis.pendingSales} sale{c.kpis.pendingSales > 1 ? "s" : ""} waiting for payment verification.</p> : null}
            </section>

            {c.campaigns.map((camp) => (
              <section key={camp.id} className="space-y-3 rounded-3xl border border-[#e4e6f0] bg-white p-4 sm:p-6" aria-label={`Campaign ${camp.name}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-base font-extrabold text-[#111319]">{camp.name}</h2>
                  <span className="rounded-full bg-[#f1f5f9] px-3 py-1 text-xs font-bold text-[#475569]">{CAMPAIGN_STATE[camp.state]} · {fmtDate(camp.startsAt)} – {fmtDate(camp.endsAt)}</span>
                </div>
                <div className="grid gap-1 text-sm">
                  <p><b>You earn:</b> {camp.commission}</p>
                  <p><b>Buyers get:</b> {camp.discount}</p>
                  {camp.events.length ? <p><b>Events:</b> {camp.events.map((e) => `${e.title} (${fmtDate(e.startsAt)})`).join(", ")}</p> : null}
                </div>
                {camp.linkUrl ? <CopyRow label="Campaign link" value={camp.linkUrl} share={`${camp.name}: ${camp.linkUrl}`} /> : null}
                {camp.brief ? <div className="rounded-xl bg-[#f8f9fc] p-3 text-sm"><p className="text-xs font-bold text-[#5e6473]">Brief</p><p className="mt-1 whitespace-pre-line">{camp.brief}</p></div> : null}
                {camp.assets.length ? (
                  <div className="space-y-2">
                    <p className="text-xs font-bold text-[#5e6473]">Brand assets</p>
                    {camp.assets.map((a, i) => (
                      <div key={i} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#eef0f6] p-3 text-sm">
                        <span className="font-bold">{a.title}</span>
                        {a.url ? <a href={a.url} target="_blank" rel="noopener noreferrer" download className="min-h-11 inline-flex items-center rounded-xl border border-[#5b3df5] px-3 font-bold text-[#5b3df5]">Download</a> : null}
                        {a.copyText ? <p className="w-full whitespace-pre-line text-[#5e6473]">{a.copyText}</p> : null}
                      </div>
                    ))}
                  </div>
                ) : null}
                <details>
                  <summary className="min-h-11 cursor-pointer py-2 text-sm font-bold text-[#5b3df5]">Numbers for this campaign</summary>
                  <div className="space-y-2 pt-2">
                    <SalesKpis k={camp.kpis} />
                    <CommissionStrip k={camp.kpis} />
                  </div>
                </details>
              </section>
            ))}

            <section className="space-y-2 rounded-3xl border border-[#e4e6f0] bg-white p-4 sm:p-6" aria-label="Recent sales">
              <h2 className="text-base font-extrabold text-[#111319]">Recent sales</h2>
              {c.recentSales.length === 0 ? <p className="text-sm text-[#5e6473]">No sales yet. Share your link to get started.</p> : null}
              <ul className="divide-y divide-[#eef0f6]">
                {c.recentSales.map((s) => {
                  const st = STATE_LABEL[s.state] ?? STATE_LABEL.pending!;
                  return (
                    <li key={s.ref} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm" data-testid={`sale-${s.ref}`}>
                      <div>
                        <p className="font-bold">{s.buyer} · {s.tickets} ticket{s.tickets === 1 ? "" : "s"} · {formatInr(s.amountInr)}</p>
                        <p className="text-xs text-[#5e6473]">{s.eventTitle} · {fmtDate(s.createdAt)} · via {s.source === "COUPON" ? "your code" : "your link"}</p>
                      </div>
                      <div className="text-right">
                        <span className={`rounded-full px-2 py-1 text-xs font-bold ${st.cls}`} title={st.help} data-state={s.state}>{st.label}</span>
                        <p className="mt-1 text-xs font-bold">{s.commissionInr === null ? "—" : formatInr(s.commissionInr)}</p>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>

            <section className="space-y-2 rounded-3xl border border-[#e4e6f0] bg-white p-4 sm:p-6" aria-label="Payouts">
              <h2 className="text-base font-extrabold text-[#111319]">Payouts received</h2>
              {c.payouts.length === 0 ? <p className="text-sm text-[#5e6473]">No payouts yet.</p> : null}
              <ul className="divide-y divide-[#eef0f6]">
                {c.payouts.map((p, i) => (
                  <li key={i} className="flex flex-wrap justify-between gap-2 py-2 text-sm">
                    <span><b>{formatInr(p.amountInr)}</b> · paid {fmtDate(p.paidOn)}{p.upiId ? ` to ${p.upiId}` : ""}</span>
                    <span className="text-xs text-[#5e6473]">UTR {p.utr}</span>
                  </li>
                ))}
              </ul>
            </section>
          </>
        )}
      </div>
    </main>
  );
}
