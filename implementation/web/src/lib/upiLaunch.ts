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
