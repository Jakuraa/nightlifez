/**
 * Decides whether an event page view sends a referral touchpoint, and what it sends.
 *
 *  - No referral code (URL ?ref= or the nlz_ref_code cookie from an earlier ref link): nothing.
 *    Plain browsing never calls the server.
 *  - With a code: one touchpoint per browser session per (event, touch type, code, placement,
 *    campaign, utm) — a reload, back/forward or a second visit to the same event in the session does not
 *    resend. A new ref link (different code/placement/utm) is a new touch and is sent.
 *
 * Pure (no DOM): the component passes location.search and document.cookie in.
 */
export const REF_CODE_COOKIE = "nlz_ref_code";
/** R2.5: creator attribution window (30 days). */
export const REF_CODE_MAX_AGE_S = 60 * 60 * 24 * 30;
export const TOUCHPOINT_ENDPOINT = "/api/tracking/touchpoint";

export interface TouchpointPayload {
  code: string;
  eventId: string;
  touchType: "PAGE_VIEW" | "CHECKOUT_START";
  placementId?: string;
  campaignId?: string;
  utmSource?: string;
  utmCampaign?: string;
}

export interface TouchpointPlan {
  /** Code from the URL: the component stores it in the nlz_ref_code cookie (as before). */
  urlCode: string | null;
  payload: TouchpointPayload;
  guardKey: string;
}

function clean(v: string | null | undefined, max = 64): string | undefined {
  const s = (v ?? "").trim();
  return s ? s.slice(0, max) : undefined;
}

export function readRefCodeCookie(cookieString: string): string | null {
  const m = cookieString.match(/(?:^|;\s*)nlz_ref_code=([^;]+)/);
  if (!m?.[1]) return null;
  try {
    return clean(decodeURIComponent(m[1])) ?? null;
  } catch {
    return null;
  }
}

export function planTouchpoint(
  search: string,
  cookieString: string,
  eventId: string,
  touchType: TouchpointPayload["touchType"]
): TouchpointPlan | null {
  const sp = new URLSearchParams(search);
  const urlCode = clean(sp.get("ref"));
  const code = urlCode ?? readRefCodeCookie(cookieString);
  if (!code || code.length < 2 || !eventId) return null;
  const campaignId = clean(sp.get("campaignId"));
  const payload: TouchpointPayload = {
    code,
    eventId,
    touchType,
    placementId: clean(sp.get("placementId")),
    // R2.5 creator campaign links carry ?campaignId=; only sent when present.
    ...(campaignId ? { campaignId } : {}),
    utmSource: clean(sp.get("utm_source")),
    utmCampaign: clean(sp.get("utm_campaign"))
  };
  const guardKey = [
    "nlz_tp",
    eventId,
    touchType,
    code.toUpperCase(),
    payload.placementId ?? "",
    payload.campaignId ?? "",
    payload.utmSource ?? "",
    payload.utmCampaign ?? ""
  ].join("|");
  return { urlCode: urlCode ?? null, payload, guardKey };
}

/** Fire-and-forget POST: sendBeacon, falling back to fetch keepalive. */
export function sendTouchpoint(payload: TouchpointPayload): void {
  const body = JSON.stringify(payload);
  try {
    if (typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function") {
      if (navigator.sendBeacon(TOUCHPOINT_ENDPOINT, new Blob([body], { type: "application/json" }))) return;
    }
  } catch {
    // fall through
  }
  void fetch(TOUCHPOINT_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
    keepalive: true
  }).catch(() => {});
}
