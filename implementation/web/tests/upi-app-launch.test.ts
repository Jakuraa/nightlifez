import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildDirectUpiPaymentInstructions } from "@nightlifez/shared";
import {
  androidAppLaunchUrl,
  appLaunchAnnouncement,
  canLaunchUpiApps,
  looksLikeUpiTransactionId,
  RETURN_TO_TAB_UTR_HINT,
  UPI_APP_LAUNCHERS
} from "../src/lib/directUpiUi.ts";

/**
 * Android app launch for Direct UPI (no gateway). The app buttons only OPEN the buyer's UPI
 * app on its home screen: the launch URL must never carry a UPI scheme, a payee, an amount or
 * the organiser's UPI ID, because NPCI OC-76A blocks link-initiated payments to this payee.
 */

const I = buildDirectUpiPaymentInstructions({
  upiId: "q157443457@ybl",
  payeeName: "Nightlifez Originals",
  amountInr: 1605,
  referenceCode: "NLZ-APPLAUNCH"
});

const ANDROID_CHROME =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36";
const ANDROID_TABLET = "Mozilla/5.0 (Linux; Android 13; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";
const IPHONE_SAFARI =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
const IPAD_SAFARI =
  "Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
const MAC_CHROME = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";
const WINDOWS_EDGE =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36 Edg/126.0.0.0";

test("launchers: Google Pay, PhonePe, Paytm and BHIM with their Android package names, in that order", () => {
  assert.deepEqual(
    UPI_APP_LAUNCHERS.map((a) => [a.id, a.label, a.androidPackage]),
    [
      ["gpay", "Google Pay", "com.google.android.apps.nbu.paisa.user"],
      ["phonepe", "PhonePe", "com.phonepe.app"],
      ["paytm", "Paytm", "net.one97.paytm"],
      ["bhim", "BHIM", "in.org.npci.upiapp"]
    ]
  );
  assert.ok(Object.isFrozen(UPI_APP_LAUNCHERS));
});

test("launch URL: a plain launcher intent with the package, ending in ;end, and no payment data", () => {
  for (const app of UPI_APP_LAUNCHERS) {
    const url = androidAppLaunchUrl(app.id);
    assert.equal(
      url,
      `intent://#Intent;action=android.intent.action.MAIN;category=android.intent.category.LAUNCHER;package=${app.androidPackage};end`
    );
    assert.ok(url.startsWith("intent://#Intent;"), `${app.id}: Chrome intent syntax`);
    assert.ok(url.includes(`;package=${app.androidPackage};`), `${app.id}: carries the package`);
    assert.ok(url.endsWith(";end"), `${app.id}: ends in ;end`);
    // No UPI scheme (as a URL or as an intent scheme=), no payment parameters, no UPI ID.
    assert.doesNotMatch(url, /upi:|tez:|phonepe:|paytmmp:|gpay:/i, `${app.id}: no UPI app scheme`);
    assert.doesNotMatch(url, /scheme=/i, `${app.id}: no intent scheme`);
    assert.doesNotMatch(url, /[?&;#]pa=|[?&;#]am=|[?&;#]pn=|[?&;#]tn=|[?&;#]cu=/i, `${app.id}: no payment parameters`);
    assert.doesNotMatch(url, /pa=|am=/i, `${app.id}: no pa= / am= anywhere`);
    assert.ok(!url.includes(I.upiId) && !url.toLowerCase().includes("@"), `${app.id}: no UPI ID`);
    assert.ok(!url.includes(I.amountText) && !url.includes(String(I.amountInr)), `${app.id}: no amount`);
    assert.doesNotMatch(url, /S\.browser_fallback_url/, `${app.id}: no fallback navigation`);
  }
  assert.throws(() => androidAppLaunchUrl("whatsapp" as never), /Unknown UPI app/);
});

test("app grid only on Android: Android phone/tablet yes; iPhone, iPad, desktop and empty UA no", () => {
  assert.equal(canLaunchUpiApps(ANDROID_CHROME), true);
  assert.equal(canLaunchUpiApps(ANDROID_TABLET), true);
  assert.equal(canLaunchUpiApps(IPHONE_SAFARI), false);
  assert.equal(canLaunchUpiApps(IPAD_SAFARI), false);
  assert.equal(canLaunchUpiApps(MAC_CHROME), false);
  assert.equal(canLaunchUpiApps(WINDOWS_EDGE), false);
  assert.equal(canLaunchUpiApps(""), false);
  assert.equal(canLaunchUpiApps(undefined), false);
});

test("hint after launch: UPI ID copied, the app's own steps, and the exact server amount", () => {
  assert.equal(appLaunchAnnouncement("gpay", I), "UPI ID copied. In Google Pay: tap Pay UPI ID → paste → enter ₹1,605.00 → pay.");
  assert.equal(appLaunchAnnouncement("phonepe", I), "UPI ID copied. In PhonePe: tap Pay UPI ID → paste → enter ₹1,605.00 → pay.");
  const odd = buildDirectUpiPaymentInstructions({ upiId: "odd.payee@ybl", payeeName: "Odd Payee", amountInr: 1234.5, referenceCode: "NLZ-ODD" });
  assert.match(appLaunchAnnouncement("bhim", odd), /enter ₹1,234\.50 → pay\.$/, "never rounded");
  assert.equal(RETURN_TO_TAB_UTR_HINT, "Paid? Paste the 12-digit UPI transaction ID from your UPI app.");
});

test("UTR soft hint: 12 digits (spaces ignored) look right; other shapes only get a hint", () => {
  assert.equal(looksLikeUpiTransactionId("634094802760"), true);
  assert.equal(looksLikeUpiTransactionId("6340 9480 2760"), true);
  assert.equal(looksLikeUpiTransactionId("T2512061234567890123456"), false);
  assert.equal(looksLikeUpiTransactionId("63409480276"), false);
});

test("panel: Android-only grid wired to copy-then-launch, return-to-tab focus, payee hint, numeric UTR input", () => {
  const panel = readFileSync(new URL("../src/components/DirectUpiPaymentPanel.tsx", import.meta.url), "utf8");
  // Android detection happens after mount (no SSR mismatch); the grid is gated on it.
  assert.match(panel, /useEffect\(\(\) => \{\s*setCanLaunchApps\(canLaunchUpiApps\(navigator\.userAgent\)\);\s*\}, \[\]\);/);
  assert.match(panel, /\{canLaunchApps \? \(\s*<div className="mb-4" data-testid=\{t\("app-launch"\)\}>/);
  // The grid lives inside the mobile (non-desktop) layout.
  const mobileStart = panel.indexOf('data-testid={t("mobile-layout")}');
  const desktopStart = panel.indexOf('data-testid={t("desktop-layout")}');
  const gridAt = panel.indexOf('data-testid={t("app-launch")}');
  assert.ok(mobileStart > 0 && gridAt > mobileStart && gridAt < desktopStart, "grid is in the mobile layout only");
  // Buttons, not links; each at least 48px tall.
  assert.match(panel, /data-testid=\{t\(`app-launch-\$\{app\.id\}`\)\}/);
  assert.match(panel, /className="min-h-12 [^"]*"/);
  // Copy the UPI ID first, then launch; nothing launches if the copy failed.
  const fn = panel.slice(panel.indexOf("async function handleAppLaunch"), panel.indexOf("async function handleSubmit"));
  const copyAt = fn.indexOf("await writeClipboard(i.upiId)");
  const launchAt = fn.indexOf("window.location.assign(launchUrl)");
  assert.ok(copyAt > 0 && launchAt > copyAt, "clipboard write happens before the launch");
  assert.match(fn, /if \(!copied\) \{[\s\S]*?return;\s*\}/, "no launch without the UPI ID on the clipboard");
  assert.match(fn, /const launchUrl = androidAppLaunchUrl\(app\);/);
  assert.match(panel, /Other UPI app\? Copy the details/);
  // Return to tab: visibilitychange / pageshow focuses the UTR field; no auto-submit, no clipboard read.
  assert.match(panel, /document\.addEventListener\("visibilitychange", onVisibilityChange\)/);
  assert.match(panel, /window\.addEventListener\("pageshow", onPageShow\)/);
  assert.match(panel, /el\.focus\(\{ preventScroll: true \}\)/);
  assert.doesNotMatch(panel, /clipboard\.read/, "never reads the clipboard");
  assert.doesNotMatch(panel, /requestSubmit|\.submit\(\)/, "never auto-submits");
  assert.match(panel, /\{RETURN_TO_TAB_UTR_HINT\}/);
  assert.match(panel, /inputMode="numeric"/);
  assert.match(panel, /autoComplete="off"/);
  // Payee row: "Pay to" + one short sentence about the account holder's name.
  assert.match(panel, /<dt className="text-xs font-semibold text-\[#5e6473\]">Pay to<\/dt>/);
  assert.match(panel, /Your UPI app may show the account holder&apos;s name instead\./);
});

test("organiser inbox explains where to find the UTR", () => {
  const inbox = readFileSync(new URL("../src/components/OrganiserPaymentInbox.tsx", import.meta.url), "utf8");
  assert.match(inbox, /Search this UTR in your bank or PhonePe Business app → Transactions\. Transaction Reference = UTR\./);
});
