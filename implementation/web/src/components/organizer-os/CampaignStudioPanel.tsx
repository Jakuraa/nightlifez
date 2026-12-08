"use client";

import { useCallback, useEffect, useState } from "react";
import {
  type CampaignAsset,
  type MarketingCampaign,
  type Organization,
  type Promoter,
  type PulseEvent,
  type ReferralLink
} from "@nightlifez/shared";

export function CampaignStudioPanel({
  org,
  events,
  onUpdated
}: {
  org: Organization;
  events: PulseEvent[];
  onUpdated: (msg: string) => Promise<void>;
}) {
  const [campaigns, setCampaigns] = useState<MarketingCampaign[]>([]);
  const [links, setLinks] = useState<ReferralLink[]>([]);
  const [assets, setAssets] = useState<CampaignAsset[]>([]);
  const [promoters, setPromoters] = useState<Promoter[]>([]);

  // Campaign form
  const [cmpName, setCmpName] = useState("");
  const [cmpModel, setCmpModel] = useState<"FIRST_CLICK" | "LAST_CLICK">("LAST_CLICK");
  const [cmpEventId, setCmpEventId] = useState(events[0]?.id ?? "");
  const [cmpBudget, setCmpBudget] = useState("25000");

  // Referral link generator
  const [linkPromoterId, setLinkPromoterId] = useState("");
  const [linkEventId, setLinkEventId] = useState(events[0]?.id ?? "");
  const [vanitySlug, setVanitySlug] = useState("");
  const [placementId, setPlacementId] = useState("ig-story");

  // Promoter coupon generator
  const [offerEventId, setOfferEventId] = useState(events[0]?.id ?? "");
  const [offerPromoterId, setOfferPromoterId] = useState("");
  const [offerCode, setOfferCode] = useState("");
  const [offerTitle, setOfferTitle] = useState("");
  const [offerValue, setOfferValue] = useState("15");

  // Marketing asset library
  const [assetTitle, setAssetTitle] = useState("");
  const [assetCopy, setAssetCopy] = useState("");
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [cmpRes, prmRes] = await Promise.all([
      fetch(`/api/organiser/campaigns?organizationId=${encodeURIComponent(org.id)}`),
      fetch(`/api/organiser/promoters?organizationId=${encodeURIComponent(org.id)}`)
    ]);
    if (cmpRes.ok) {
      const data = await cmpRes.json();
      setCampaigns(data.campaigns ?? []);
      setLinks(data.links ?? []);
      setAssets(data.assets ?? []);
    }
    if (prmRes.ok) {
      const pData = await prmRes.json();
      const plist: Promoter[] = pData.promoters ?? [];
      setPromoters(plist);
      if (plist[0] && !linkPromoterId) setLinkPromoterId(plist[0].id);
    }
  }, [org.id, linkPromoterId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (events[0]) {
      if (!cmpEventId) setCmpEventId(events[0].id);
      if (!linkEventId) setLinkEventId(events[0].id);
      if (!offerEventId) setOfferEventId(events[0].id);
    }
  }, [events, cmpEventId, linkEventId, offerEventId]);

  /**
   * The campaign a new link/coupon for this event belongs to: one that is not
   * ended and covers the event (event-specific first). Never an arbitrary
   * campaigns[0]: the server rejects ended / other-event campaigns anyway.
   */
  function campaignIdForEvent(eventId: string): string | null {
    const open = campaigns.filter((c) => c.status !== "ENDED" && Date.parse(c.endsAt) > Date.now());
    const specific = open.find((c) => c.eventIds.includes(eventId));
    const orgWide = open.find((c) => c.eventIds.length === 0);
    return (specific ?? orgWide)?.id ?? null;
  }

  async function handleCreateCampaign(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const res = await fetch("/api/organiser/campaigns", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "UPSERT_CAMPAIGN",
        organizationId: org.id,
        name: cmpName,
        eventIds: [cmpEventId],
        attributionModel: cmpModel,
        attributionWindowDays: 14,
        budgetInr: Number(cmpBudget) || 0,
        status: "ACTIVE",
        startsAt: new Date().toISOString(),
        endsAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString()
      })
    });
    const json = await res.json();
    if (!res.ok) {
      setError(json?.error ?? "Could not save campaign");
      return;
    }
    setCmpName("");
    await load();
    await onUpdated(`Campaign "${json.campaign.name}" created (${json.campaign.attributionModel}).`);
  }

  async function handleCreateLink(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const res = await fetch("/api/organiser/campaigns", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "CREATE_LINK",
        organizationId: org.id,
        campaignId: campaignIdForEvent(linkEventId),
        promoterId: linkPromoterId,
        eventId: linkEventId,
        vanitySlug: vanitySlug.trim() || null,
        placementId: placementId.trim() || null,
        utmSource: "partner",
        utmMedium: "referral"
      })
    });
    const json = await res.json();
    if (!res.ok) {
      setError(json?.error ?? "Could not create referral link");
      return;
    }
    setVanitySlug("");
    await load();
    await onUpdated(`Tracking link /r/${json.link.vanitySlug || json.link.code} generated.`);
  }

  async function handleCreateCoupon(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const res = await fetch("/api/organiser/offers", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        eventId: offerEventId,
        campaignId: campaignIdForEvent(offerEventId),
        promoterId: offerPromoterId || null,
        code: offerCode,
        title: offerTitle,
        description: `${offerValue}% campaign promo code`,
        kind: "PERCENT_CAP",
        discountValue: Number(offerValue) || 10,
        maxDiscountInr: 500,
        minOrderInr: 500,
        minQty: 1,
        perUserLimit: 1,
        expiresAt: new Date(Date.now() + 60 * 24 * 60 * 60 * 1000).toISOString()
      })
    });
    const json = await res.json();
    if (!res.ok) {
      setError(json?.error ?? "Could not create campaign coupon");
      return;
    }
    setOfferCode("");
    setOfferTitle("");
    await onUpdated(`Campaign coupon ${json.offer.code} active.`);
  }

  async function handleCreateAsset(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const res = await fetch("/api/organiser/campaigns", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "CREATE_ASSET",
        organizationId: org.id,
        campaignId: campaigns[0]?.id ?? null,
        title: assetTitle,
        assetType: "COPY",
        copyText: assetCopy
      })
    });
    if (!res.ok) {
      const json = await res.json();
      setError(json?.error ?? "Could not add asset");
      return;
    }
    setAssetTitle("");
    setAssetCopy("");
    await load();
    await onUpdated("Marketing kit asset published to the Creator Portal.");
  }

  return (
    <section className="space-y-4">
      {error ? <p className="rounded-xl bg-[#fee2e2] px-4 py-2 text-xs font-bold text-[#dc2626]">{error}</p> : null}

      <div className="grid gap-4 lg:grid-cols-2">
        <form onSubmit={handleCreateCampaign} className="space-y-2.5 rounded-2xl border border-[#e4e6f0] bg-white p-5">
          <h2 className="text-base font-extrabold text-[#111319]">1. Create Marketing Campaign</h2>
          <input type="text" required value={cmpName} onChange={(e) => setCmpName(e.target.value)} placeholder="Campaign name (e.g. Summer Launch Wave)" className="w-full rounded-xl border border-[#e4e6f0] px-3 py-2 text-xs" />
          <div className="grid grid-cols-2 gap-2">
            <select value={cmpEventId} onChange={(e) => setCmpEventId(e.target.value)} className="rounded-xl border border-[#e4e6f0] bg-white px-3 py-2 text-xs font-bold">
              {events.map((e) => (
                <option key={e.id} value={e.id}>{e.title}</option>
              ))}
            </select>
            <select value={cmpModel} onChange={(e) => setCmpModel(e.target.value as "FIRST_CLICK" | "LAST_CLICK")} className="rounded-xl border border-[#e4e6f0] bg-white px-3 py-2 text-xs font-bold">
              <option value="LAST_CLICK">Attribution: Last Click (14d)</option>
              <option value="FIRST_CLICK">Attribution: First Click (14d)</option>
            </select>
          </div>
          <div className="flex gap-2">
            <input type="number" value={cmpBudget} onChange={(e) => setCmpBudget(e.target.value)} placeholder="Budget INR" className="w-36 rounded-xl border border-[#e4e6f0] px-3 py-2 text-xs" />
            <button type="submit" className="flex-1 rounded-xl bg-[#5b3df5] py-2 text-xs font-bold text-white">Launch Campaign</button>
          </div>
        </form>

        <form onSubmit={handleCreateLink} className="space-y-2.5 rounded-2xl border border-[#e4e6f0] bg-white p-5">
          <h2 className="text-base font-extrabold text-[#111319]">2. Generate Tracking &amp; Vanity Links</h2>
          <div className="grid grid-cols-2 gap-2">
            <select value={linkPromoterId} onChange={(e) => setLinkPromoterId(e.target.value)} required className="rounded-xl border border-[#e4e6f0] bg-white px-3 py-2 text-xs font-bold">
              <option value="">Select partner...</option>
              {promoters.map((p) => (
                <option key={p.id} value={p.id}>{p.name} ({p.referralCode})</option>
              ))}
            </select>
            <select value={linkEventId} onChange={(e) => setLinkEventId(e.target.value)} className="rounded-xl border border-[#e4e6f0] bg-white px-3 py-2 text-xs font-bold">
              {events.map((e) => (
                <option key={e.id} value={e.id}>{e.title}</option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <input type="text" value={vanitySlug} onChange={(e) => setVanitySlug(e.target.value)} placeholder="Vanity slug (e.g. vip-karan)" className="rounded-xl border border-[#e4e6f0] px-3 py-2 text-xs" />
            <input type="text" value={placementId} onChange={(e) => setPlacementId(e.target.value)} placeholder="Placement (ig-story, qr-flyer)" className="rounded-xl border border-[#e4e6f0] px-3 py-2 text-xs" />
          </div>
          <button type="submit" className="w-full rounded-xl bg-[#111319] py-2 text-xs font-bold text-white">Create Referral Link</button>
        </form>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <form onSubmit={handleCreateCoupon} className="space-y-2.5 rounded-2xl border border-[#e4e6f0] bg-white p-5">
          <h2 className="text-base font-extrabold text-[#111319]">3. Creator Coupon Code</h2>
          <div className="grid grid-cols-2 gap-2">
            <select value={offerEventId} onChange={(e) => setOfferEventId(e.target.value)} className="rounded-xl border border-[#e4e6f0] bg-white px-3 py-2 text-xs font-bold">
              {events.map((e) => (
                <option key={e.id} value={e.id}>{e.title}</option>
              ))}
            </select>
            <select value={offerPromoterId} onChange={(e) => setOfferPromoterId(e.target.value)} className="rounded-xl border border-[#e4e6f0] bg-white px-3 py-2 text-xs font-bold">
              <option value="">General event offer (unassigned)</option>
              {promoters.map((p) => (
                <option key={p.id} value={p.id}>Credit: {p.name}</option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <input type="text" required value={offerCode} onChange={(e) => setOfferCode(e.target.value.toUpperCase())} placeholder="Code (KARAN15)" className="rounded-xl border border-[#e4e6f0] px-3 py-2 text-xs" />
            <input type="text" required value={offerTitle} onChange={(e) => setOfferTitle(e.target.value)} placeholder="Title (15% Off)" className="rounded-xl border border-[#e4e6f0] px-3 py-2 text-xs" />
            <input type="number" min={1} max={100} value={offerValue} onChange={(e) => setOfferValue(e.target.value)} placeholder="% Off" className="rounded-xl border border-[#e4e6f0] px-3 py-2 text-xs" />
          </div>
          <button type="submit" className="w-full rounded-xl bg-[#5b3df5] py-2 text-xs font-bold text-white">Save Coupon Code</button>
        </form>

        <form onSubmit={handleCreateAsset} className="space-y-2.5 rounded-2xl border border-[#e4e6f0] bg-white p-5">
          <h2 className="text-base font-extrabold text-[#111319]">4. Partner Swipe Copy &amp; Asset Kit ({assets.length})</h2>
          <input type="text" required value={assetTitle} onChange={(e) => setAssetTitle(e.target.value)} placeholder="Asset title (e.g. IG Reel Caption)" className="w-full rounded-xl border border-[#e4e6f0] px-3 py-2 text-xs" />
          <textarea rows={2} required value={assetCopy} onChange={(e) => setAssetCopy(e.target.value)} placeholder="Approved promotional copy or poster link..." className="w-full rounded-xl border border-[#e4e6f0] px-3 py-2 text-xs" />
          <button type="submit" className="w-full rounded-xl bg-[#111319] py-2 text-xs font-bold text-white">Add to Asset Library</button>
        </form>
      </div>

      <div className="rounded-2xl border border-[#e4e6f0] bg-white p-5 text-xs">
        <h3 className="text-sm font-extrabold text-[#111319]">Active Campaigns ({campaigns.length}) &amp; Referral Links ({links.length})</h3>
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          {campaigns.map((c) => (
            <div key={c.id} className="rounded-xl bg-[#f6f7fb] p-3">
              <div className="font-bold text-[#111319]">{c.name} · <span className="text-[#5b3df5]">{c.attributionModel}</span></div>
              <div className="text-[#5e6473]">Status: {c.status} · Window: {c.attributionWindowDays}d · Events: {c.eventIds.length}</div>
            </div>
          ))}
          {links.map((l) => (
            <div key={l.id} className="rounded-xl bg-[#f6f7fb] p-3">
              <div className="font-bold text-[#111319]">/r/{l.vanitySlug || l.code}</div>
              <div className="text-[#5e6473]">Placement: {l.placementId ?? "direct"} → {l.destinationPath}</div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
