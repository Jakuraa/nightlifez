"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { formatInr, type CreatorApplication, type MarketingCampaign, type Organization, type PulseEvent } from "@nightlifez/shared";

type Kpis = {
  clicks: number | null;
  uniqueVisitors: number | null;
  checkoutsStarted: number | null;
  verifiedSales: number;
  ticketsSold: number;
  grossAttributedInr: number;
  pendingSales: number;
  commission: { earned: number; held: number; payable: number; paid: number; reversed: number; review: number; pendingEstimateInr: number };
};
type CreatorRow = {
  rank: number;
  promoterId: string;
  name: string;
  handle: string | null;
  code: string;
  status: string;
  kpis: Kpis;
  payableBalanceInr: number;
  paidThisFyInr: number;
  tdsWarning: string | null;
  openFlags: number;
  campaigns: Array<{ campaignId: string; name: string; overrideMode: string | null; overrideValue: number | null; status: string }>;
};
type Flag = { id: string; creatorName: string; creatorHandle: string | null; bookingRef: string | null; kind: string; detail: string | null; status: string; createdAt: string };

const FLAG_LABEL: Record<string, string> = {
  SELF_REFERRAL: "Self-referral (buyer is the creator)",
  BUYER_MANY_CODES: "Same buyer across many creators",
  CLICK_SPIKE_NO_CHECKOUT: "Click spike with no checkouts",
  DUPLICATE_UTR: "UTR already used on another payment",
  MATCHING_PROMOTER_SESSION_IP: "Creator's own device",
  HIGH_VELOCITY_SAME_ATTENDEE: "Many orders from one buyer in 15 min"
};

const input = "min-h-11 rounded-xl border border-[#e4e6f0] bg-white px-3 py-2 text-sm";
const btn = "min-h-11 rounded-xl bg-[#5b3df5] px-4 py-2 text-sm font-bold text-white disabled:opacity-50";
const btnGhost = "min-h-11 rounded-xl border border-[#e4e6f0] bg-white px-3 py-2 text-sm font-bold text-[#111319]";

/** A count where null means "no data" (no link exists yet), shown as an em dash, never as 0. */
function Num({ v, inr = false }: { v: number | null; inr?: boolean }) {
  if (v === null) return <span title="No data yet: this creator has no link">—</span>;
  return <>{inr ? formatInr(v) : v.toLocaleString("en-IN")}</>;
}

function toLocalInput(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * R2.5 Creators tab: campaign terms, invites and approvals, the ranked creator table with KPIs,
 * CSV export, overrides, suspension, payouts (with the TDS warning) and fraud flags.
 */
export function CreatorsPanel({ org, events, onUpdated }: { org: Organization; events: PulseEvent[]; onUpdated: (msg: string) => Promise<void> }) {
  const [creators, setCreators] = useState<CreatorRow[]>([]);
  const [flags, setFlags] = useState<Flag[]>([]);
  const [campaigns, setCampaigns] = useState<MarketingCampaign[]>([]);
  const [applications, setApplications] = useState<CreatorApplication[]>([]);
  const [fy, setFy] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);

  const load = useCallback(async () => {
    const q = `organizationId=${encodeURIComponent(org.id)}`;
    const [cRes, campRes, appRes] = await Promise.all([
      fetch(`/api/organiser/creator-program?${q}`, { cache: "no-store" }),
      fetch(`/api/organiser/campaigns?${q}`, { cache: "no-store" }),
      fetch(`/api/organiser/creators?${q}`, { cache: "no-store" })
    ]);
    const c = await cRes.json().catch(() => ({}));
    if (!cRes.ok) setError(c?.error ?? "Could not load creators");
    else {
      setCreators(c.creators ?? []);
      setFlags(c.flags ?? []);
      setFy(c.financialYear ?? "");
    }
    if (campRes.ok) setCampaigns(((await campRes.json()).campaigns ?? []) as MarketingCampaign[]);
    if (appRes.ok) setApplications((((await appRes.json()).applications ?? []) as CreatorApplication[]).filter((a) => a.status === "APPLIED" || a.status === "UNDER_REVIEW"));
    setLoaded(true);
  }, [org.id]);

  useEffect(() => {
    void load();
  }, [load]);

  async function call(body: Record<string, unknown>, ok: string): Promise<Record<string, unknown> | null> {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/organiser/creator-program", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ organizationId: org.id, ...body })
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json?.error ?? "Could not save");
        return null;
      }
      setNotice(ok);
      await load();
      await onUpdated(ok);
      return json;
    } finally {
      setBusy(false);
    }
  }

  // ---- campaign terms
  const now = Date.now();
  const [campId, setCampId] = useState("");
  const [cName, setCName] = useState("");
  const [cSlug, setCSlug] = useState("");
  const [cEvents, setCEvents] = useState<string[]>([]);
  const [cStart, setCStart] = useState(toLocalInput(new Date(now).toISOString()));
  const [cEnd, setCEnd] = useState(toLocalInput(new Date(now + 14 * 86400e3).toISOString()));
  const [cMode, setCMode] = useState<"PERCENTAGE" | "FLAT">("PERCENTAGE");
  const [cValue, setCValue] = useState("10");
  const [dMode, setDMode] = useState<"NONE" | "FLAT" | "PERCENT">("NONE");
  const [dValue, setDValue] = useState("0");
  const [holdHours, setHoldHours] = useState("48");
  const [brief, setBrief] = useState("");

  function editCampaign(c: MarketingCampaign) {
    setCampId(c.id);
    setCName(c.name);
    setCSlug(c.slug ?? "");
    setCEvents(c.eventIds);
    setCStart(toLocalInput(c.startsAt));
    setCEnd(toLocalInput(c.endsAt));
    setCMode(c.commissionMode ?? "PERCENTAGE");
    setCValue(String(c.commissionValue ?? 10));
    setDMode(c.discountMode ?? "NONE");
    setDValue(String(c.discountValue ?? 0));
    setHoldHours(String(c.refundHoldHours ?? 48));
    setBrief(c.briefText ?? "");
  }

  async function saveCampaign(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/organiser/campaigns", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "UPSERT_CAMPAIGN",
          organizationId: org.id,
          ...(campId ? { id: campId } : {}),
          name: cName,
          slug: cSlug || null,
          eventIds: cEvents,
          startsAt: new Date(cStart).toISOString(),
          endsAt: new Date(cEnd).toISOString(),
          attributionModel: "LAST_CLICK",
          attributionWindowDays: 30,
          commissionMode: cMode,
          commissionValue: Number(cValue),
          discountMode: dMode,
          discountValue: dMode === "NONE" ? 0 : Number(dValue),
          refundHoldHours: Number(holdHours),
          briefText: brief || null
        })
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json?.error ?? "Could not save the campaign");
        return;
      }
      setCampId(json.campaign.id);
      setNotice("Campaign saved. Creator codes updated.");
      await load();
    } finally {
      setBusy(false);
    }
  }

  // ---- brand assets
  const [assetCamp, setAssetCamp] = useState("");
  const [assetTitle, setAssetTitle] = useState("");
  const [assetUrl, setAssetUrl] = useState("");
  const [assetText, setAssetText] = useState("");
  async function addAsset(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/organiser/campaigns", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "CREATE_ASSET",
          organizationId: org.id,
          campaignId: assetCamp,
          title: assetTitle,
          assetType: assetUrl ? "IMAGE" : "CAPTION",
          url: assetUrl || null,
          copyText: assetText || null
        })
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) setError(json?.error ?? "Could not add the asset");
      else {
        setNotice("Brand asset added. Creators see it in their portal.");
        setAssetTitle("");
        setAssetUrl("");
        setAssetText("");
      }
    } finally {
      setBusy(false);
    }
  }

  // ---- invite / approve
  const [invCamp, setInvCamp] = useState("");
  const [invName, setInvName] = useState("");
  const [invPhone, setInvPhone] = useState("");
  const [invHandle, setInvHandle] = useState("");
  const [lastInvite, setLastInvite] = useState<{ linkUrl: string; code: string; whatsapp: string } | null>(null);
  const [appHandle, setAppHandle] = useState<Record<string, string>>({});
  const [appCamp, setAppCamp] = useState<Record<string, string>>({});

  async function invite(e: React.FormEvent) {
    e.preventDefault();
    const out = await call({ action: "INVITE", campaignId: invCamp, name: invName, phone: invPhone, handle: invHandle }, "Creator invited.");
    if (out) {
      setLastInvite({ linkUrl: String(out.linkUrl), code: String(out.referralCode), whatsapp: String(out.whatsapp) });
      setInvName("");
      setInvPhone("");
      setInvHandle("");
    }
  }

  async function approve(app: CreatorApplication) {
    const campaignId = appCamp[app.id] || campaigns[0]?.id || "";
    const handle = (appHandle[app.id] ?? "").trim();
    if (!campaignId || !handle) {
      setError("Pick a campaign and a handle for this creator.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/organiser/creators", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ applicationId: app.id, organizationId: org.id, decision: "APPROVED", referralCode: handle.replace(/[^a-z0-9]/gi, "").toUpperCase().slice(0, 12) || undefined, commissionPercent: 0 })
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.promoterId) {
        setError(json?.error ?? "Could not approve");
        return;
      }
      await call({ action: "SET_TERMS", campaignId, promoterId: json.promoterId, handle }, `${app.displayName} approved into the campaign.`);
    } finally {
      setBusy(false);
    }
  }

  // ---- per-creator actions
  const [open, setOpen] = useState<string | null>(null);
  const [ovCamp, setOvCamp] = useState("");
  const [ovMode, setOvMode] = useState<"" | "FLAT" | "PERCENTAGE">("");
  const [ovValue, setOvValue] = useState("");
  const [payAmount, setPayAmount] = useState("");
  const [payUpi, setPayUpi] = useState("");
  const [payUtr, setPayUtr] = useState("");
  const [payDate, setPayDate] = useState(new Date().toISOString().slice(0, 10));
  const [payResult, setPayResult] = useState<{ promoterId: string; paidThisFyInr: number; tdsWarning: string | null } | null>(null);

  async function recordPayout(c: CreatorRow) {
    const out = await call(
      { action: "RECORD_PAYOUT", promoterId: c.promoterId, amountInr: Number(payAmount), upiId: payUpi || null, utr: payUtr, paidOn: payDate, idempotencyKey: `pay-${c.promoterId}-${payUtr}` },
      `Payout of ${formatInr(Number(payAmount))} recorded for ${c.name}.`
    );
    if (out) {
      setPayResult({ promoterId: c.promoterId, paidThisFyInr: Number(out.paidThisFyInr), tdsWarning: (out.tdsWarning as string | null) ?? null });
      setPayAmount("");
      setPayUtr("");
    }
  }

  const openFlags = useMemo(() => flags.filter((f) => f.status === "OPEN"), [flags]);
  const [clearNote, setClearNote] = useState<Record<string, string>>({});

  return (
    <section className="space-y-4" aria-label="Creators">
      <div className="rounded-2xl border border-[#e4e6f0] bg-white p-4 sm:p-5">
        <h2 className="text-base font-extrabold text-[#111319]">Creators</h2>
        <p className="mt-1 text-sm text-[#5e6473]">
          Creators earn only on payments you verify. Each creator gets a link and a code; a code wins over a link. Commissions are held until {holdHours || 48}h after the event (the refund window), then become payable. You pay creators yourself by UPI and record it here.
        </p>
        {error ? <p role="alert" className="mt-2 rounded-lg bg-[#fee2e2] px-3 py-2 text-sm font-bold text-[#b91c1c]">{error}</p> : null}
        {notice ? <p role="status" className="mt-2 rounded-lg bg-[#dcfce7] px-3 py-2 text-sm font-bold text-[#166534]">{notice}</p> : null}
      </div>

      {/* 1. Campaign terms */}
      <form onSubmit={saveCampaign} className="space-y-3 rounded-2xl border border-[#e4e6f0] bg-white p-4 sm:p-5" aria-label="Campaign terms">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-extrabold text-[#111319]">1. Campaign terms</h3>
          {campaigns.length ? (
            <select aria-label="Edit an existing campaign" className={input} value={campId} onChange={(e) => { const c = campaigns.find((x) => x.id === e.target.value); if (c) editCampaign(c); else setCampId(""); }}>
              <option value="">New campaign</option>
              {campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          ) : null}
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="grid gap-1 text-xs font-bold text-[#5e6473]">Campaign name<input required className={input} value={cName} onChange={(e) => setCName(e.target.value)} /></label>
          <label className="grid gap-1 text-xs font-bold text-[#5e6473]">Link name (optional, /r/handle/<i>name</i>)<input className={input} value={cSlug} onChange={(e) => setCSlug(e.target.value.toLowerCase())} placeholder="launch" /></label>
          <label className="grid gap-1 text-xs font-bold text-[#5e6473]">Starts<input type="datetime-local" required className={input} value={cStart} onChange={(e) => setCStart(e.target.value)} /></label>
          <label className="grid gap-1 text-xs font-bold text-[#5e6473]">Ends<input type="datetime-local" required className={input} value={cEnd} onChange={(e) => setCEnd(e.target.value)} /></label>
          <label className="grid gap-1 text-xs font-bold text-[#5e6473]">Creator commission
            <span className="flex gap-2">
              <select aria-label="Commission type" className={input} value={cMode} onChange={(e) => setCMode(e.target.value as "PERCENTAGE" | "FLAT")}>
                <option value="PERCENTAGE">% of net paid</option>
                <option value="FLAT">₹ per order</option>
              </select>
              <input aria-label="Commission value" type="number" min={0} max={cMode === "PERCENTAGE" ? 100 : 100000} required className={`${input} w-28`} value={cValue} onChange={(e) => setCValue(e.target.value)} />
            </span>
          </label>
          <label className="grid gap-1 text-xs font-bold text-[#5e6473]">Buyer discount with a creator code
            <span className="flex gap-2">
              <select aria-label="Discount type" className={input} value={dMode} onChange={(e) => setDMode(e.target.value as "NONE" | "FLAT" | "PERCENT")}>
                <option value="NONE">No discount</option>
                <option value="FLAT">₹ off</option>
                <option value="PERCENT">% off</option>
              </select>
              {dMode !== "NONE" ? <input aria-label="Discount value" type="number" min={0} max={dMode === "PERCENT" ? 100 : 100000} className={`${input} w-28`} value={dValue} onChange={(e) => setDValue(e.target.value)} /> : null}
            </span>
          </label>
          <label className="grid gap-1 text-xs font-bold text-[#5e6473]">Refund window after the event (hours)<input type="number" min={0} max={720} className={input} value={holdHours} onChange={(e) => setHoldHours(e.target.value)} /></label>
        </div>
        <fieldset className="grid gap-1">
          <legend className="text-xs font-bold text-[#5e6473]">Events in this campaign</legend>
          <div className="flex flex-wrap gap-2">
            {events.map((ev) => (
              <label key={ev.id} className="flex min-h-11 items-center gap-2 rounded-xl border border-[#e4e6f0] px-3 text-sm">
                <input type="checkbox" checked={cEvents.includes(ev.id)} onChange={(e) => setCEvents((prev) => (e.target.checked ? [...prev, ev.id] : prev.filter((x) => x !== ev.id)))} />
                {ev.title}
              </label>
            ))}
          </div>
        </fieldset>
        <label className="grid gap-1 text-xs font-bold text-[#5e6473]">Brief for creators<textarea rows={3} className={input} value={brief} onChange={(e) => setBrief(e.target.value)} placeholder="What to post, when, and the must-say lines." /></label>
        <button type="submit" disabled={busy || cEvents.length === 0} className={btn}>{campId ? "Save campaign" : "Create campaign"}</button>
      </form>

      {/* Brand assets */}
      <form onSubmit={addAsset} className="space-y-2 rounded-2xl border border-[#e4e6f0] bg-white p-4 sm:p-5" aria-label="Brand assets">
        <h3 className="text-sm font-extrabold text-[#111319]">Brand assets</h3>
        <p className="text-xs text-[#5e6473]">Add an image link (Drive, Canva, Dropbox) or a caption. Creators get a download link and a copy button.</p>
        <div className="grid gap-2 sm:grid-cols-2">
          <select aria-label="Campaign for the asset" required className={input} value={assetCamp} onChange={(e) => setAssetCamp(e.target.value)}>
            <option value="">Campaign…</option>
            {campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <input required className={input} placeholder="Title (e.g. Poster 4:5)" value={assetTitle} onChange={(e) => setAssetTitle(e.target.value)} />
          <input type="url" className={input} placeholder="Image link (https://…)" value={assetUrl} onChange={(e) => setAssetUrl(e.target.value)} />
          <input className={input} placeholder="Caption text" value={assetText} onChange={(e) => setAssetText(e.target.value)} />
        </div>
        <button type="submit" disabled={busy} className={btnGhost}>Add asset</button>
      </form>

      {/* 2. Invite / approve */}
      <form onSubmit={invite} className="space-y-2 rounded-2xl border border-[#e4e6f0] bg-white p-4 sm:p-5" aria-label="Invite a creator">
        <h3 className="text-sm font-extrabold text-[#111319]">2. Invite a creator</h3>
        <p className="text-xs text-[#5e6473]">They sign in with WhatsApp on this number and land on their link, code and brief.</p>
        <div className="grid gap-2 sm:grid-cols-2">
          <select aria-label="Campaign" required className={input} value={invCamp} onChange={(e) => setInvCamp(e.target.value)}>
            <option value="">Campaign…</option>
            {campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <input required className={input} placeholder="Creator name" value={invName} onChange={(e) => setInvName(e.target.value)} />
          <input required inputMode="tel" className={input} placeholder="WhatsApp number (+91…)" value={invPhone} onChange={(e) => setInvPhone(e.target.value)} />
          <input required className={input} placeholder="Handle (a-z 0-9 _ -)" pattern="[a-zA-Z0-9_-]{3,30}" value={invHandle} onChange={(e) => setInvHandle(e.target.value)} />
        </div>
        <button type="submit" disabled={busy} className={btn}>Invite creator</button>
        {lastInvite ? (
          <p className="rounded-lg bg-[#f4f1ff] px-3 py-2 text-sm text-[#111319]" data-testid="invite-result">
            Link <b>{lastInvite.linkUrl}</b> · code <b>{lastInvite.code}</b> · WhatsApp: {lastInvite.whatsapp === "DRY_RUN" ? "not sent (live sends are off)" : lastInvite.whatsapp}
          </p>
        ) : null}
      </form>

      {applications.length ? (
        <div className="space-y-2 rounded-2xl border border-[#e4e6f0] bg-white p-4 sm:p-5" aria-label="Creator applications">
          <h3 className="text-sm font-extrabold text-[#111319]">Applications ({applications.length})</h3>
          {applications.map((a) => (
            <div key={a.id} className="grid gap-2 rounded-xl border border-[#eef0f6] p-3 sm:grid-cols-[1fr_auto_auto_auto] sm:items-center">
              <div className="text-sm">
                <b>{a.displayName}</b> · {a.primaryPlatform} · {a.followerCount.toLocaleString("en-IN")} followers
              </div>
              <select aria-label={`Campaign for ${a.displayName}`} className={input} value={appCamp[a.id] ?? ""} onChange={(e) => setAppCamp((p) => ({ ...p, [a.id]: e.target.value }))}>
                <option value="">Campaign…</option>
                {campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
              <input aria-label={`Handle for ${a.displayName}`} className={input} placeholder="handle" value={appHandle[a.id] ?? ""} onChange={(e) => setAppHandle((p) => ({ ...p, [a.id]: e.target.value }))} />
              <button type="button" disabled={busy} className={btn} onClick={() => void approve(a)}>Approve</button>
            </div>
          ))}
        </div>
      ) : null}

      {/* 3. Creators */}
      <div className="space-y-3 rounded-2xl border border-[#e4e6f0] bg-white p-4 sm:p-5" aria-label="Creator performance">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-extrabold text-[#111319]">3. Creators, ranked by verified sales</h3>
          <a className={btnGhost} href={`/api/organiser/creator-program?organizationId=${encodeURIComponent(org.id)}&format=csv`}>Export CSV (no buyer data)</a>
        </div>
        {!loaded ? <p className="text-sm text-[#5e6473]">Loading…</p> : creators.length === 0 ? <p className="text-sm text-[#5e6473]">No creators yet. Invite one above.</p> : null}
        {creators.map((c) => (
          <article key={c.promoterId} className="rounded-xl border border-[#eef0f6] p-3" data-testid={`creator-${c.handle ?? c.promoterId}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-extrabold text-[#111319]">
                #{c.rank} {c.name} {c.handle ? <span className="font-bold text-[#5b3df5]">@{c.handle}</span> : null} <span className="text-xs text-[#5e6473]">code {c.code}</span>
              </p>
              <span className={`rounded-full px-2 py-1 text-xs font-bold ${c.status === "ACTIVE" ? "bg-[#dcfce7] text-[#166534]" : "bg-[#fee2e2] text-[#b91c1c]"}`}>{c.status === "ACTIVE" ? "Active" : "Suspended"}</span>
            </div>
            <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-xs sm:grid-cols-4 lg:grid-cols-6">
              <div><dt className="text-[#5e6473]">Clicks</dt><dd className="font-bold"><Num v={c.kpis.clicks} /></dd></div>
              <div><dt className="text-[#5e6473]">Unique visitors</dt><dd className="font-bold"><Num v={c.kpis.uniqueVisitors} /></dd></div>
              <div><dt className="text-[#5e6473]">Checkouts started</dt><dd className="font-bold"><Num v={c.kpis.checkoutsStarted} /></dd></div>
              <div><dt className="text-[#5e6473]">Verified sales</dt><dd className="font-bold">{c.kpis.verifiedSales}</dd></div>
              <div><dt className="text-[#5e6473]">Tickets sold</dt><dd className="font-bold">{c.kpis.ticketsSold}</dd></div>
              <div><dt className="text-[#5e6473]">Gross attributed</dt><dd className="font-bold">{formatInr(c.kpis.grossAttributedInr)}</dd></div>
              <div><dt className="text-[#5e6473]">Awaiting verification</dt><dd className="font-bold">{c.kpis.pendingSales}</dd></div>
              <div><dt className="text-[#5e6473]">Earned</dt><dd className="font-bold">{formatInr(c.kpis.commission.earned)}</dd></div>
              <div><dt className="text-[#5e6473]">Held (refund window)</dt><dd className="font-bold">{formatInr(c.kpis.commission.held)}</dd></div>
              <div><dt className="text-[#5e6473]">In review</dt><dd className="font-bold">{formatInr(c.kpis.commission.review)}</dd></div>
              <div><dt className="text-[#5e6473]">Payable now</dt><dd className="font-bold text-[#166534]">{formatInr(c.payableBalanceInr)}</dd></div>
              <div><dt className="text-[#5e6473]">Paid ({fy})</dt><dd className="font-bold">{formatInr(c.paidThisFyInr)}</dd></div>
            </dl>
            {c.tdsWarning ? <p className="mt-2 rounded-lg bg-[#fef3c7] px-3 py-2 text-xs font-bold text-[#92400e]">Paid {formatInr(c.paidThisFyInr)} in {fy}. {c.tdsWarning}</p> : null}
            {c.openFlags ? <p className="mt-2 text-xs font-bold text-[#b91c1c]">{c.openFlags} open flag{c.openFlags > 1 ? "s" : ""}: see below</p> : null}
            <div className="mt-2 flex flex-wrap gap-2">
              <button type="button" className={btnGhost} onClick={() => setOpen(open === c.promoterId ? null : c.promoterId)} aria-expanded={open === c.promoterId}>
                {open === c.promoterId ? "Close" : "Pay / settings"}
              </button>
              <button
                type="button"
                className={btnGhost}
                disabled={busy}
                onClick={() => void call({ action: "SET_STATUS", promoterId: c.promoterId, status: c.status === "ACTIVE" ? "SUSPENDED" : "ACTIVE" }, c.status === "ACTIVE" ? `${c.name} suspended.` : `${c.name} reactivated.`)}
              >
                {c.status === "ACTIVE" ? "Suspend" : "Reactivate"}
              </button>
            </div>
            {open === c.promoterId ? (
              <div className="mt-3 grid gap-3 border-t border-[#eef0f6] pt-3 lg:grid-cols-2">
                <form onSubmit={(e) => { e.preventDefault(); void recordPayout(c); }} className="space-y-2" aria-label={`Record payout for ${c.name}`}>
                  <p className="text-xs font-extrabold">Record a payout (you pay by UPI; nothing moves automatically)</p>
                  <input required type="number" min={1} max={c.payableBalanceInr || undefined} className={`${input} w-full`} placeholder={`Amount (payable ${formatInr(c.payableBalanceInr)})`} value={payAmount} onChange={(e) => setPayAmount(e.target.value)} />
                  <input className={`${input} w-full`} placeholder="Creator UPI ID (name@bank)" value={payUpi} onChange={(e) => setPayUpi(e.target.value)} />
                  <input required minLength={3} className={`${input} w-full`} placeholder="UTR / reference" value={payUtr} onChange={(e) => setPayUtr(e.target.value)} />
                  <input required type="date" className={`${input} w-full`} value={payDate} onChange={(e) => setPayDate(e.target.value)} aria-label="Paid on" />
                  <button type="submit" disabled={busy || c.payableBalanceInr <= 0} className={btn}>Save payout</button>
                  {payResult?.promoterId === c.promoterId ? (
                    <p className="text-xs">Paid this financial year: <b>{formatInr(payResult.paidThisFyInr)}</b>{payResult.tdsWarning ? <span className="ml-1 font-bold text-[#92400e]">{payResult.tdsWarning}</span> : null}</p>
                  ) : null}
                </form>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void call(
                      { action: "SET_TERMS", promoterId: c.promoterId, campaignId: ovCamp, commissionMode: ovMode || null, commissionValue: ovMode ? Number(ovValue) : null },
                      ovMode ? `Override saved for ${c.name}.` : `${c.name} uses the campaign rate.`
                    );
                  }}
                  className="space-y-2"
                  aria-label={`Commission override for ${c.name}`}
                >
                  <p className="text-xs font-extrabold">Campaigns and commission override</p>
                  <ul className="text-xs text-[#5e6473]">
                    {c.campaigns.map((cc) => (
                      <li key={cc.campaignId}>{cc.name}: {cc.overrideMode ? (cc.overrideMode === "FLAT" ? `₹${cc.overrideValue} per order (override)` : `${cc.overrideValue}% (override)`) : "campaign rate"}{cc.status !== "ACTIVE" ? " · removed" : ""}</li>
                    ))}
                  </ul>
                  <select required className={`${input} w-full`} value={ovCamp} onChange={(e) => setOvCamp(e.target.value)} aria-label="Campaign">
                    <option value="">Campaign…</option>
                    {campaigns.map((cp) => <option key={cp.id} value={cp.id}>{cp.name}</option>)}
                  </select>
                  <span className="flex gap-2">
                    <select className={input} value={ovMode} onChange={(e) => setOvMode(e.target.value as "" | "FLAT" | "PERCENTAGE")} aria-label="Override type">
                      <option value="">Use campaign rate</option>
                      <option value="PERCENTAGE">% of net paid</option>
                      <option value="FLAT">₹ per order</option>
                    </select>
                    {ovMode ? <input type="number" min={0} className={`${input} w-28`} value={ovValue} onChange={(e) => setOvValue(e.target.value)} aria-label="Override value" /> : null}
                  </span>
                  <button type="submit" disabled={busy} className={btnGhost}>Save</button>
                </form>
              </div>
            ) : null}
          </article>
        ))}
      </div>

      {/* 4. Fraud flags */}
      <div className="space-y-2 rounded-2xl border border-[#e4e6f0] bg-white p-4 sm:p-5" aria-label="Fraud flags">
        <h3 className="text-sm font-extrabold text-[#111319]">4. Flags ({openFlags.length} open)</h3>
        <p className="text-xs text-[#5e6473]">Flags never reject anything. A flagged commission stays out of payable until you clear it.</p>
        {openFlags.length === 0 ? <p className="text-sm text-[#5e6473]">No open flags.</p> : null}
        {openFlags.map((f) => (
          <div key={f.id} className="grid gap-2 rounded-xl border border-[#fde68a] bg-[#fffbeb] p-3 sm:grid-cols-[1fr_auto_auto] sm:items-center">
            <p className="text-sm">
              <b>{FLAG_LABEL[f.kind] ?? f.kind}</b> · {f.creatorName}{f.creatorHandle ? ` (@${f.creatorHandle})` : ""}{f.bookingRef ? ` · booking ${f.bookingRef}` : ""}
              {f.detail ? <span className="block text-xs text-[#5e6473]">{f.detail}</span> : null}
            </p>
            <input className={input} placeholder="Note (why it is fine)" value={clearNote[f.id] ?? ""} onChange={(e) => setClearNote((p) => ({ ...p, [f.id]: e.target.value }))} aria-label="Clear note" />
            <button type="button" disabled={busy} className={btnGhost} onClick={() => void call({ action: "CLEAR_FLAG", flagId: f.id, note: clearNote[f.id] ?? "" }, "Flag cleared.")}>Clear flag</button>
          </div>
        ))}
      </div>
    </section>
  );
}
