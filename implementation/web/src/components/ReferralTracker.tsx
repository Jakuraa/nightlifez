"use client";

import { useEffect } from "react";

export function ReferralTracker({
  eventId,
  touchType = "PAGE_VIEW"
}: {
  eventId: string;
  touchType?: "PAGE_VIEW" | "CHECKOUT_START";
}) {
  useEffect(() => {
    if (typeof window === "undefined") return;
    const sp = new URLSearchParams(window.location.search);
    let ref = sp.get("ref")?.trim() || "";
    if (ref) {
      document.cookie = `nlz_ref_code=${encodeURIComponent(ref.toUpperCase())}; path=/; max-age=${60 * 60 * 24 * 30}; samesite=lax`;
    } else {
      const match = document.cookie.match(/(?:^|;\s*)nlz_ref_code=([^;]+)/);
      if (match?.[1]) {
        ref = decodeURIComponent(match[1]);
      }
    }
    if (!ref) return;

    void fetch("/api/tracking/touchpoint", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        code: ref,
        eventId,
        touchType,
        placementId: sp.get("placementId") || undefined,
        campaignId: sp.get("campaignId") || undefined,
        utmSource: sp.get("utm_source") || undefined,
        utmCampaign: sp.get("utm_campaign") || undefined
      })
    }).catch(() => {});
  }, [eventId, touchType]);

  return null;
}
