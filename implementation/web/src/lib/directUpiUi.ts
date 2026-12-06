import {
  formatExactInr,
  InvalidUtrError,
  normalizeUtr,
  type DirectUpiPaymentInstructions,
  type DirectUpiPaymentStatus
} from "@nightlifez/shared";

/**
 * Pure presentation logic for the Direct UPI buyer panel, kept out of the React
 * component so it can be unit-tested without a DOM.
 */

/**
 * The primary mobile action "Copy UPI ID & Amount". The clipboard holds one value
 * at a time, and UPI apps take the UPI ID and the amount in separate fields.
 * Pasting both at once would put an invalid VPA in the "Pay to UPI ID" field. So
 * the primary button copies them in the order the UPI app asks for them: first
 * tap copies the UPI ID, second tap copies the exact amount.
 */
export type PrimaryCopyStep = "UPI_ID" | "AMOUNT" | "DONE";

export interface PrimaryCopyAction {
  step: PrimaryCopyStep;
  /** Button label for this step. */
  label: string;
  /** Value written to the clipboard when the button is tapped (null when done). */
  value: string | null;
  /** Step after a successful copy. */
  next: PrimaryCopyStep;
  /** Live-region announcement after copying. */
  announcement: string;
}

export function primaryCopyAction(step: PrimaryCopyStep, i: DirectUpiPaymentInstructions): PrimaryCopyAction {
  const amount = formatExactInr(i.amountInr);
  if (step === "UPI_ID") {
    return {
      step,
      label: "Copy UPI ID & Amount",
      value: i.upiId,
      next: "AMOUNT",
      announcement: `UPI ID ${i.upiId} copied. Paste it under "Pay to UPI ID". Tap again to copy the amount.`
    };
  }
  if (step === "AMOUNT") {
    return {
      step,
      label: `UPI ID copied ✓ — now copy amount ${amount}`,
      value: i.amountText,
      next: "DONE",
      announcement: `Amount ${i.amountText} copied. Paste it as the amount in your UPI app.`
    };
  }
  return {
    step,
    label: `UPI ID & amount ${amount} copied ✓ — copy again`,
    value: null,
    next: "UPI_ID",
    announcement: "Copied. Open your UPI app to pay."
  };
}

export function directUpiSteps(mode: "mobile" | "desktop", i: DirectUpiPaymentInstructions): string[] {
  const amount = formatExactInr(i.amountInr);
  if (mode === "desktop") {
    return [
      "Open any UPI app on your phone and choose Scan QR.",
      "Scan the QR code on this screen.",
      `Check that the payee name shown in your app is "${i.payeeName}".`,
      `Check that the amount is exactly ${amount}. Do not change it.`,
      `Keep the note "${i.note}" if your app shows it.`,
      "Complete the payment in your UPI app.",
      "Copy the 12-digit UTR / UPI reference from the payment receipt.",
      "Come back here and submit the UTR below."
    ];
  }
  return [
    "Open your preferred UPI app (any UPI app works).",
    'Choose "Pay to UPI ID" (sometimes "Pay UPI ID / Number").',
    `Paste or type the organiser's UPI ID: ${i.upiId}`,
    `Check that the payee name shown is "${i.payeeName}" before you continue.`,
    `Enter exactly ${amount}. Do not round it.`,
    `Add "${i.referenceCode}" in the note / message if your app allows it.`,
    "Complete the payment and copy the 12-digit UTR / UPI reference from the receipt.",
    "Return to NIGHTLIFEZ and submit the UTR below."
  ];
}

export type DirectUpiTone = "pending" | "review" | "success" | "error" | "muted";

export function paymentStatusCopy(
  status: DirectUpiPaymentStatus,
  productNoun: string
): { label: string; tone: DirectUpiTone; message: string } {
  switch (status) {
    case "PENDING_PAYMENT":
      return {
        label: "Awaiting your payment",
        tone: "pending",
        message: `Pay the organiser directly, then submit your UTR. Your ${productNoun} will be issued after the organiser confirms the money reached their bank account.`
      };
    case "AWAITING_ORGANISER_VERIFICATION":
      return {
        label: "Payment submitted · awaiting organiser verification",
        tone: "review",
        message: `The organiser is checking their bank account for your payment. Your ${productNoun} will be issued as soon as they confirm it. You don't need to pay again.`
      };
    case "CONFIRMED":
      return {
        label: "Payment verified",
        tone: "success",
        message: `The organiser confirmed your payment. Your ${productNoun} is ready.`
      };
    case "REJECTED":
      return {
        label: "Payment not verified",
        tone: "error",
        message: "The organiser could not find this payment in their bank account. Contact the organiser with your UTR if you were debited."
      };
    case "EXPIRED":
      return {
        label: "Payment window expired",
        tone: "muted",
        message: "This booking expired before a payment was submitted. If you were debited, contact the organiser with your UTR."
      };
    default:
      return { label: "Cancelled", tone: "muted", message: "This booking was cancelled." };
  }
}

/** Client-side UTR check mirroring the server rule (the server re-validates). */
export function checkUtrInput(raw: string): { ok: true; utr: string } | { ok: false; error: string } {
  try {
    return { ok: true, utr: normalizeUtr(raw) };
  } catch (err) {
    return { ok: false, error: err instanceof InvalidUtrError ? err.message : "Invalid UTR." };
  }
}

export function canSubmitUtr(status: DirectUpiPaymentStatus): boolean {
  return status === "PENDING_PAYMENT" || status === "AWAITING_ORGANISER_VERIFICATION";
}

/**
 * NPCI caps P2P "QR share & pay" (a QR saved to the photo gallery and scanned from
 * there) at ₹2,000. Above that, payer apps refuse the gallery scan, so the panel
 * must not offer "Save QR image" for larger amounts.
 */
export const GALLERY_QR_P2P_LIMIT_INR = 2000;

/** True only when the exact server amount can be paid by scanning a saved QR. */
export function canOfferSavedQr(amountInr: number): boolean {
  return Number.isFinite(amountInr) && amountInr > 0 && amountInr <= GALLERY_QR_P2P_LIMIT_INR;
}

/**
 * Help for buyers who saw "You've exceeded the bank limit" in GPay / PhonePe /
 * Paytm. That message is the payer app blocking a P2P payment started from a link
 * or a saved QR (NPCI OC-76A); it is not the buyer's bank limit and no money left
 * their account. The fix is to pay by entering the UPI ID and amount by hand.
 */
export function bankLimitHelp(i: DirectUpiPaymentInstructions): { title: string; points: string[] } {
  const amount = formatExactInr(i.amountInr);
  return {
    title: 'Saw "You\'ve exceeded the bank limit"?',
    points: [
      "No money was debited. Your UPI app blocked the payment before it started, so you have not paid yet.",
      "This is a UPI rule for paying a person from a link or a saved QR. It is not your bank's daily limit.",
      `Pay again with "Pay to UPI ID": enter the UPI ID ${i.upiId} and the amount ${amount} (${i.amountText}) exactly.`,
      `Check that the payee name is "${i.payeeName}", then add "${i.referenceCode}" in the note if your app allows it.`,
      "Or scan the QR live from another phone or a computer screen instead of from your photo gallery."
    ]
  };
}

/**
 * Android app launch without a payment request.
 *
 * Device evidence (6 Dec 2026): upi://pay links to the organiser (a personal ID, or a small
 * merchant registered to an individual) are blocked by NPCI OC-76A, but "Pay to UPI ID"
 * entered by hand works. So on Android we only OPEN the buyer's UPI app on its home screen,
 * after copying the UPI ID; the buyer pastes it and types the amount. The launch URL is a
 * plain Chrome intent for the app's launcher: no UPI scheme, no payee, no amount, no UPI ID.
 */
export type UpiLaunchApp = "gpay" | "phonepe" | "paytm" | "bhim";

export interface UpiAppLauncher {
  id: UpiLaunchApp;
  label: string;
  androidPackage: string;
}

export const UPI_APP_LAUNCHERS: readonly UpiAppLauncher[] = Object.freeze([
  { id: "gpay", label: "Google Pay", androidPackage: "com.google.android.apps.nbu.paisa.user" },
  { id: "phonepe", label: "PhonePe", androidPackage: "com.phonepe.app" },
  { id: "paytm", label: "Paytm", androidPackage: "net.one97.paytm" },
  { id: "bhim", label: "BHIM", androidPackage: "in.org.npci.upiapp" }
]);

function launcherFor(app: UpiLaunchApp): UpiAppLauncher {
  const found = UPI_APP_LAUNCHERS.find((a) => a.id === app);
  if (!found) throw new Error(`Unknown UPI app: ${String(app)}`);
  return found;
}

/** Chrome-on-Android intent that opens the app's launcher activity. Carries no payment data. */
export function androidAppLaunchUrl(app: UpiLaunchApp): string {
  const { androidPackage } = launcherFor(app);
  return `intent://#Intent;action=android.intent.action.MAIN;category=android.intent.category.LAUNCHER;package=${androidPackage};end`;
}

/** App buttons are offered on Android only; iOS and desktop keep the copy + QR flow. */
export function canLaunchUpiApps(userAgent: string | null | undefined): boolean {
  return /Android/i.test(String(userAgent ?? ""));
}

/** One-line hint shown (and announced) after the UPI ID is copied and the app is opened. */
export function appLaunchAnnouncement(app: UpiLaunchApp, i: DirectUpiPaymentInstructions): string {
  return `UPI ID copied. In ${launcherFor(app).label}: tap Pay UPI ID → paste → enter ${formatExactInr(i.amountInr)} → pay.`;
}

/** Shown next to the UTR field when the buyer comes back from their UPI app. */
export const RETURN_TO_TAB_UTR_HINT = "Paid? Paste the 12-digit UPI transaction ID from your UPI app.";

/** UPI transaction IDs (UTRs) are 12 digits; anything else only gets a soft, non-blocking hint. */
export function looksLikeUpiTransactionId(raw: string): boolean {
  return /^\d{12}$/.test(String(raw ?? "").replace(/\s+/g, ""));
}
