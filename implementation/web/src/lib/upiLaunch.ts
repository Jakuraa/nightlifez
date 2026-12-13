import type { UpiIntentDiagnostics } from "@nightlifez/shared";

/**
 * Opening a UPI app WITHOUT any payment data (Android Chrome only).
 *
 * Device facts (6 Dec 2026): a upi://pay link with pa/am is declined by the payer app
 * for both a personal and a merchant UPI ID. So these URLs carry no pa=, no am= and no
 * UPI ID, ever: they only open the app; the buyer pastes the copied UPI ID by hand.
 *
 * Every intent:// URL carries S.browser_fallback_url, so when the app is missing or the
 * intent is refused, Chrome loads our page (with a #tag) instead of the Play Store.
 *
 *   L1  launcher activity      intent://#Intent;action=MAIN;category=LAUNCHER;package=…
 *   L2  upi scheme, no params  intent://pay#Intent;scheme=upi;package=…
 *   L3  package only           intent://#Intent;package=…
 *   L4  bare app scheme        (device lab only; cannot carry a fallback, see the lab page)
 */

export type UpiApp = "gpay" | "phonepe" | "paytm" | "bhim";

export interface UpiAppInfo {
  id: UpiApp;
  label: string;
  androidPackage: string;
}

export const UPI_APPS: readonly UpiAppInfo[] = Object.freeze([
  { id: "gpay", label: "GPay", androidPackage: "com.google.android.apps.nbu.paisa.user" },
  { id: "phonepe", label: "PhonePe", androidPackage: "com.phonepe.app" },
  { id: "paytm", label: "Paytm", androidPackage: "net.one97.paytm" },
  { id: "bhim", label: "BHIM", androidPackage: "in.org.npci.upiapp" }
]);

export type AppLaunchMethod = "L1" | "L2" | "L3" | "L4";

/** Methods the checkout may use: only intent:// forms, which can carry a fallback URL. */
export const APP_LAUNCH_METHODS_FOR_CHECKOUT = Object.freeze(["L1", "L2", "L3"] as const);
export type CheckoutLaunchMethod = (typeof APP_LAUNCH_METHODS_FOR_CHECKOUT)[number];

/** Hash Chrome comes back with when the checkout's app launch fails. */
export const APP_NOT_OPENED_HASH = "app-not-opened";

/** Hash Chrome comes back with when no UPI app is installed for P2M intent. */
export const UPI_APP_UNAVAILABLE_HASH = "upi-app-unavailable";

export function upiAppInfo(app: UpiApp): UpiAppInfo {
  const found = UPI_APPS.find((a) => a.id === app);
  if (!found) throw new Error(`Unknown UPI app: ${String(app)}`);
  return found;
}

/** `pageUrl` without its hash, plus `#tag`. */
export function fallbackUrlFor(pageUrl: string, tag: string): string {
  const base = pageUrl.split("#")[0];
  return `${base}#${tag}`;
}

/** An intent:// URL for L1–L3. Throws for anything else. */
export function buildIntentLaunchUrl(app: UpiApp, method: CheckoutLaunchMethod, fallbackUrl: string): string {
  const pkg = upiAppInfo(app).androidPackage;
  const fb = `S.browser_fallback_url=${encodeURIComponent(fallbackUrl)}`;
  switch (method) {
    case "L1":
      return `intent://#Intent;action=android.intent.action.MAIN;category=android.intent.category.LAUNCHER;package=${pkg};${fb};end`;
    case "L2":
      return `intent://pay#Intent;scheme=upi;package=${pkg};${fb};end`;
    case "L3":
      return `intent://#Intent;package=${pkg};${fb};end`;
    default:
      throw new Error(`Launch method ${String(method)} cannot carry a fallback URL.`);
  }
}

/** True when the URL is safe by our rules: no payment parameters, no UPI ID. */
export function launchUrlCarriesNoPaymentData(url: string): boolean {
  const decoded = decodeURIComponent(url);
  return !/[?&;]pa=|[?&;]am=|[?&;]pn=|[?&;]tn=|@/i.test(decoded) && !/^upi:\/\/pay/i.test(decoded);
}

/** The app grid is offered on Android only; other platforms get the "yano" screen. */
export function isAndroidUserAgent(userAgent: string | null | undefined): boolean {
  return /Android/i.test(String(userAgent ?? ""));
}

/** In-app WebViews (Instagram, Facebook, WhatsApp, Android WebView) often block intent:// and upi:// schemes. */
export function isInAppWebViewUserAgent(userAgent: string | null | undefined): boolean {
  const ua = String(userAgent ?? "");
  return /(?:;\s*wv\)|Instagram|FBAN|FBAV|WhatsApp|Line\/|Snapchat)/i.test(ua);
}

/** Firefox for Android has known S.browser_fallback_url over-redirection bugs. */
export function isFirefoxAndroidUserAgent(userAgent: string | null | undefined): boolean {
  const ua = String(userAgent ?? "");
  return /Android/i.test(ua) && /Firefox\//i.test(ua);
}

/**
 * Evaluates whether a browser User-Agent is eligible for Android one-tap UPI P2M intent checkout.
 * Desktop, iOS/iPadOS, and Android in-app WebViews are ineligible and fall back to QR/manual flows.
 */
export function isEligibleP2mMobileUserAgent(
  userAgent: string | null | undefined
): { eligible: true } | { eligible: false; reason: "UNSUPPORTED_DEVICE" | "UNSUPPORTED_BROWSER" } {
  const ua = String(userAgent ?? "");
  if (!isAndroidUserAgent(ua)) {
    return { eligible: false, reason: "UNSUPPORTED_DEVICE" };
  }
  if (isInAppWebViewUserAgent(ua)) {
    return { eligible: false, reason: "UNSUPPORTED_BROWSER" };
  }
  return { eligible: true };
}

/**
 * Wraps a validated `upi://pay?...` P2M intent URI into an Android `intent://pay?...` URI
 * with `scheme=upi` and `action=android.intent.action.VIEW` (no `package=`, so Android
 * presents the user's installed UPI app chooser / default UPI app).
 */
export function buildP2mAndroidIntentUrl(
  upiPayUri: string,
  fallbackUrl: string,
  options?: { includeFallback?: boolean }
): string {
  const match = /^upi:\/\/pay\?(.+)$/.exec(String(upiPayUri ?? ""));
  if (!match) {
    throw new Error("P2M Android intent requires a validated upi://pay?... URI.");
  }
  const includeFallback = options?.includeFallback !== false;
  const fbPart = includeFallback ? `S.browser_fallback_url=${encodeURIComponent(fallbackUrl)};` : "";
  return `intent://pay?${match[1]}#Intent;scheme=upi;action=android.intent.action.VIEW;${fbPart}end`;
}

/**
 * Fires a non-blocking, PII-free diagnostic event for one-tap UPI app-launch attempts
 * and observable browser outcomes (`NO_APP`, `BLOCKED`, `RETURNED_TO_BROWSER`).
 * Never affects checkout state or payment confirmation.
 */
export function reportUpiLaunchDiagnostic(
  diagnostics: UpiIntentDiagnostics | null | undefined,
  launchResult: "LAUNCH_ATTEMPTED" | "NO_APP" | "BLOCKED" | "RETURNED_TO_BROWSER"
): void {
  if (!diagnostics || typeof window === "undefined" || typeof fetch !== "function") return;
  try {
    void fetch("/api/checkout/upi-diagnostic", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      keepalive: true,
      body: JSON.stringify({
        ...diagnostics,
        attemptTimestamp: new Date().toISOString(),
        launchResult
      })
    }).catch(() => {});
  } catch {
    // Diagnostics must never interfere with payment or fallback flows.
  }
}
