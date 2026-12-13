/**
 * Helpers for the 4-step Android Mobile Manual UPI Checkout Wizard.
 * Kept pure (with safe browser clipboard/sessionStorage guards) so unit tests
 * can verify step order, persistence, manual copy fallback, and instructions.
 */

export type AndroidUpiWizardStep = 1 | 2 | 3 | 4;

export interface AndroidWizardStepMeta {
  step: AndroidUpiWizardStep;
  shortLabel: string;
  title: string;
}

export const ANDROID_WIZARD_STEPS: readonly AndroidWizardStepMeta[] = Object.freeze([
  { step: 1, shortLabel: "Review", title: "Review payment" },
  { step: 2, shortLabel: "Copy UPI", title: "Copy organiser UPI ID" },
  { step: 3, shortLabel: "Pay", title: "Pay in your UPI app" },
  { step: 4, shortLabel: "Confirm", title: "Submit payment reference" }
]);

export function clampWizardStep(step: number): AndroidUpiWizardStep {
  if (step <= 1 || !Number.isFinite(step)) return 1;
  if (step >= 4) return 4;
  return Math.trunc(step) as AndroidUpiWizardStep;
}

export function parseStoredWizardStep(raw: string | null | undefined): AndroidUpiWizardStep {
  const n = Number.parseInt(String(raw ?? "").trim(), 10);
  return n >= 1 && n <= 4 ? (n as AndroidUpiWizardStep) : 1;
}

export function wizardStorageKey(scope: string, referenceCode: string): string {
  return `nlz-android-upi-wizard:${scope}:${referenceCode.trim().toUpperCase()}`;
}

export function readStoredWizardStep(scope: string, referenceCode: string): AndroidUpiWizardStep {
  if (typeof window === "undefined") return 1;
  try {
    return parseStoredWizardStep(window.sessionStorage.getItem(wizardStorageKey(scope, referenceCode)));
  } catch {
    return 1;
  }
}

export function writeStoredWizardStep(
  scope: string,
  referenceCode: string,
  step: AndroidUpiWizardStep
): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(wizardStorageKey(scope, referenceCode), String(step));
  } catch {
    // Ignore storage quota / private mode restrictions.
  }
}

export function buildManualPayInstructions(params: {
  upiId: string;
  payeeName: string;
  amountDisplay: string;
  amountText: string;
}): string[] {
  return [
    "Open Google Pay, PhonePe, Paytm or your preferred UPI app manually.",
    'Choose "Pay to UPI ID".',
    `Paste the copied organiser UPI ID: ${params.upiId}`,
    `Verify the payee name shown is "${params.payeeName}".`,
    `Enter the exact amount displayed in NIGHTLIFEZ: ${params.amountDisplay} (${params.amountText}).`,
    "Complete the payment using your UPI PIN and note your 12-digit UTR / reference."
  ];
}

/**
 * Copies text to clipboard using Clipboard API first, then execCommand fallback.
 * Resolves `true` only when a copy path actually succeeded so callers can reliably
 * display a manual-copy fallback when clipboard permissions are denied.
 */
export async function copyToClipboardWithFallback(value: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(value);
      return true;
    } catch {
      // Fall through to legacy textarea selection copy.
    }
  }
  if (typeof document === "undefined") return false;
  try {
    const ta = document.createElement("textarea");
    ta.value = value;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = typeof document.execCommand === "function" ? Boolean(document.execCommand("copy")) : false;
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}
