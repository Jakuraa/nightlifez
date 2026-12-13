"use client";

import { useEffect } from "react";
import { planTouchpoint, REF_CODE_COOKIE, REF_CODE_MAX_AGE_S, sendTouchpoint } from "@/lib/referralBeacon";

/**
 * Records a referral touchpoint for this event page view, only when the visitor came through a
 * referral (a ?ref= link now, or the nlz_ref_code cookie from an earlier one), and at most once
 * per browser session for the same event and link. Plain browsing sends nothing.
 *
 * The cached event page renders this; it reads the URL in the browser, so the HTML stays shared.
 */
export function ReferralTracker({
  eventId,
  touchType = "PAGE_VIEW"
}: {
  eventId: string;
  touchType?: "PAGE_VIEW" | "CHECKOUT_START";
}) {
  useEffect(() => {
    const plan = planTouchpoint(window.location.search, document.cookie, eventId, touchType);
    if (!plan) return;
    if (plan.urlCode) {
      document.cookie = `${REF_CODE_COOKIE}=${encodeURIComponent(plan.urlCode.toUpperCase())}; path=/; max-age=${REF_CODE_MAX_AGE_S}; samesite=lax`;
    }
    try {
      if (window.sessionStorage.getItem(plan.guardKey)) return;
      window.sessionStorage.setItem(plan.guardKey, "1");
    } catch {
      // storage blocked (private mode): send; the server de-duplicates attribution by visitor
    }
    sendTouchpoint(plan.payload);
  }, [eventId, touchType]);

  return null;
}
