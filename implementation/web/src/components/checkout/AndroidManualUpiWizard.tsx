"use client";

import { useEffect, useState, type ReactNode } from "react";
import { formatExactInr } from "@nightlifez/shared";
import {
  ANDROID_WIZARD_STEPS,
  buildManualPayStep2Copy,
  buildManualVerifyChecklist,
  clampWizardStep,
  copyToClipboardWithFallback,
  readStoredWizardStep,
  writeStoredWizardStep,
  type AndroidUpiWizardStep
} from "@/lib/androidUpiWizard";
import { PrimaryButton, QrImage, SecondaryButton } from "./ui";

export interface AndroidManualUpiWizardProps {
  scope: "ticket" | "pass" | "trip";
  title: string;
  subtitle?: string | null;
  referenceCode: string;
  amountInr: number;
  /** Exact unformatted numeric string for copying into a UPI app (e.g. "1200" or "2450.00"). */
  amountCopyText: string;
  payeeName: string;
  upiId: string;
  qrPayload?: string | null;
  qrNote?: string | null;
  organiserNote?: string | null;
  holdSlot?: ReactNode;
  step5Form: ReactNode;
  testIdPrefix?: string;
}

/**
 * Guided 5-step manual UPI checkout wizard for Android mobile web browsers.
 * Never constructs or launches `upi://pay` or `intent://pay` URLs, never pins a
 * package, never auto-switches to QR, and never auto-confirms payment.
 */
export function AndroidManualUpiWizard({
  scope,
  title,
  subtitle,
  referenceCode,
  amountInr,
  amountCopyText,
  payeeName,
  upiId,
  qrPayload,
  qrNote,
  organiserNote,
  holdSlot,
  step5Form,
  testIdPrefix = "wizard"
}: AndroidManualUpiWizardProps) {
  const [step, setStep] = useState<AndroidUpiWizardStep>(() => readStoredWizardStep(scope, referenceCode));
  const [copyStatus, setCopyStatus] = useState<"idle" | "copied" | "failed">("idle");
  const [copiedTarget, setCopiedTarget] = useState<"upi" | "amount">("upi");

  useEffect(() => {
    setStep(readStoredWizardStep(scope, referenceCode));
  }, [scope, referenceCode]);

  function goToStep(next: number) {
    const clamped = clampWizardStep(next);
    setStep(clamped);
    writeStoredWizardStep(scope, referenceCode, clamped);
    if (typeof window !== "undefined" && typeof window.scrollTo === "function") {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }

  async function handleCopy(target: "upi" | "amount", value: string) {
    setCopiedTarget(target);
    const ok = await copyToClipboardWithFallback(value);
    setCopyStatus(ok ? "copied" : "failed");
  }

  const amountDisplay = formatExactInr(amountInr);
  const currentMeta = ANDROID_WIZARD_STEPS[step - 1];
  const step2Copy = buildManualPayStep2Copy(upiId);
  const verifyChecklist = buildManualVerifyChecklist({
    payeeName,
    upiId,
    amountDisplay,
    amountText: amountCopyText
  });
  const tid = (suffix: string) => (testIdPrefix === "wizard" ? `wizard-${suffix}` : `${testIdPrefix}-wizard-${suffix}`);

  return (
    <div
      className="space-y-4"
      data-testid="android-upi-wizard"
      data-step={step}
      data-scope={scope}
    >
      {/* 5-step progress indicator */}
      <div className="rounded-2xl border border-[#e4e6f0] bg-[#f9f9fd] p-3" data-testid={tid("stepper")}>
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="font-extrabold text-[#5b3df5]" data-testid="wizard-step-label">
            Step {step} of 5 · {currentMeta.title}
          </span>
          <span className="font-mono text-[11px] font-bold text-[#5e6473]">Manual UPI</span>
        </div>
        <ol className="mt-2.5 grid grid-cols-5 gap-1" aria-label="Checkout progress">
          {ANDROID_WIZARD_STEPS.map((s) => {
            const active = s.step === step;
            const done = s.step < step;
            return (
              <li
                key={s.step}
                aria-current={active ? "step" : undefined}
                data-testid={`wizard-step-${s.step}`}
                data-step-state={active ? "active" : done ? "done" : "pending"}
                className={`min-w-0 rounded-xl border px-1 py-1.5 text-center transition-colors ${
                  active
                    ? "border-[#5b3df5] bg-[#efeafe] text-[#4328d6]"
                    : done
                    ? "border-emerald-300 bg-emerald-50 text-emerald-900"
                    : "border-[#e4e6f0] bg-white text-[#5e6473]"
                }`}
              >
                <span className="block text-[10px] font-black leading-none">{done ? "✓" : s.step}</span>
                <span className="mt-1 block truncate text-[10px] font-bold leading-tight">{s.shortLabel}</span>
              </li>
            );
          })}
        </ol>
      </div>

      {/* Step 1 — Copy organiser UPI ID */}
      {step === 1 ? (
        <div className="space-y-4" data-testid="wizard-panel-1">
          <div className="rounded-2xl border border-[#e4e6f0] bg-white p-3.5 text-xs">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="font-bold text-[#111319]">{title}</p>
                {subtitle ? <p className="text-[#5e6473]">{subtitle}</p> : null}
                <p className="mt-0.5 text-[#5e6473]">
                  Reference{" "}
                  <span className="font-mono font-bold text-[#111319]" data-testid="wizard-review-ref">
                    {referenceCode}
                  </span>
                </p>
              </div>
              <div className="shrink-0 text-right">
                <p className="text-[11px] font-semibold text-[#5e6473]">Pay exact amount</p>
                <p className="text-lg font-black text-[#111319]" data-testid="pay-amount">
                  {amountDisplay}
                </p>
              </div>
            </div>
            <p className="mt-2 text-[#5e6473]">
              Authorised organiser:{" "}
              <strong className="text-[#111319]" data-testid="pay-payee">
                {payeeName}
              </strong>
            </p>
            {holdSlot ? <div className="mt-2">{holdSlot}</div> : null}
          </div>

          <div className="space-y-3 rounded-2xl border border-[#5b3df5]/30 bg-[#f9f9fd] p-4">
            <div>
              <p className="text-xs font-semibold text-[#5e6473]">Organiser UPI ID (server-verified)</p>
              <p
                className="mt-1 break-all select-all rounded-xl border border-[#e4e6f0] bg-white px-3.5 py-3 font-mono text-lg font-black text-[#111319]"
                data-testid="pay-upi-id-value"
              >
                {upiId}
              </p>
            </div>

            <SecondaryButton
              className="min-h-12 w-full border-[#5b3df5] bg-white text-base font-extrabold text-[#4328d6] hover:bg-[#efeafe]"
              onClick={() => void handleCopy("upi", upiId)}
              data-testid="wizard-copy-upi-btn"
            >
              {copyStatus === "copied" && copiedTarget === "upi" ? "UPI ID copied ✓" : "Copy UPI ID"}
            </SecondaryButton>

            {copyStatus === "copied" && copiedTarget === "upi" ? (
              <p
                className="rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-900"
                role="status"
                data-testid="wizard-copied-confirm"
              >
                UPI ID copied! Tap Continue to open your UPI app manually.
              </p>
            ) : null}

            {copyStatus === "failed" && copiedTarget === "upi" ? (
              <div
                className="space-y-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950"
                role="alert"
                data-testid="wizard-clipboard-fallback"
              >
                <p className="font-bold">Clipboard access is blocked. Select and copy manually:</p>
                <input
                  readOnly
                  value={upiId}
                  onClick={(e) => e.currentTarget.select()}
                  aria-label="Organiser UPI ID for manual copy"
                  data-testid="wizard-manual-copy-input"
                  className="min-h-11 w-full rounded-lg border border-amber-300 bg-white px-3 font-mono text-sm font-bold text-[#111319]"
                />
              </div>
            ) : null}
          </div>

          {organiserNote ? (
            <p className="rounded-xl bg-[#f6f7fb] px-3 py-2 text-xs text-[#5e6473]">
              <span className="font-bold text-[#111319]">Organiser note: </span>
              {organiserNote}
            </p>
          ) : null}
        </div>
      ) : null}

      {/* Step 2 — Open the buyer's UPI app manually */}
      {step === 2 ? (
        <div className="space-y-4" data-testid="wizard-panel-2">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#e4e6f0] bg-[#f9f9fd] px-3.5 py-2.5 text-xs">
            <span>
              Pay <strong className="text-[#111319]" data-testid="pay-amount">{amountDisplay}</strong> to{" "}
              <strong className="text-[#111319]" data-testid="pay-payee">{payeeName}</strong>
            </span>
            <span className="font-mono font-bold text-[#5e6473]">{referenceCode}</span>
          </div>

          <div
            className="space-y-3 rounded-2xl border border-[#e4e6f0] bg-white p-4 text-sm text-[#111319]"
            data-testid="wizard-open-app-instructions"
          >
            <p className="font-bold leading-snug">{step2Copy.headline}</p>
            <p className="text-xs leading-relaxed text-[#5e6473]">{step2Copy.pasteHint}</p>
            <p
              className="break-all select-all rounded-xl border border-[#e4e6f0] bg-[#f9f9fd] px-3 py-2.5 font-mono text-sm font-black text-[#111319]"
              data-testid="pay-upi-id-value"
            >
              {upiId}
            </p>
            <SecondaryButton
              className="min-h-11 w-full text-xs"
              onClick={() => void handleCopy("upi", upiId)}
              data-testid="wizard-step2-copy-upi"
            >
              {copyStatus === "copied" && copiedTarget === "upi" ? "UPI ID copied ✓" : "Copy UPI ID again"}
            </SecondaryButton>
            {copyStatus === "failed" && copiedTarget === "upi" ? (
              <div
                className="space-y-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950"
                role="alert"
                data-testid="wizard-clipboard-fallback"
              >
                <p className="font-bold">Clipboard access is blocked. Copy manually:</p>
                <input
                  readOnly
                  value={upiId}
                  onClick={(e) => e.currentTarget.select()}
                  aria-label="Organiser UPI ID for manual copy"
                  data-testid="wizard-manual-copy-input"
                  className="min-h-11 w-full rounded-lg border border-amber-300 bg-white px-3 font-mono text-sm font-bold text-[#111319]"
                />
              </div>
            ) : null}
          </div>

          <p className="rounded-xl bg-[#f6f7fb] px-3 py-2.5 text-xs text-[#5e6473]">
            Switch to your UPI app yourself to paste the UPI ID, then come back here for the exact payable amount.
          </p>
        </div>
      ) : null}

      {/* Step 3 — Copy and enter the exact amount */}
      {step === 3 ? (
        <div className="space-y-4" data-testid="wizard-panel-3">
          <div className="space-y-3 rounded-2xl border border-[#5b3df5]/30 bg-[#f9f9fd] p-4 text-center">
            <p className="text-xs font-semibold uppercase tracking-wide text-[#5e6473]">
              Exact server-calculated amount
            </p>
            <p className="text-4xl font-black tracking-tight text-[#111319]" data-testid="pay-amount">
              {amountDisplay}
            </p>
            <p className="text-xs text-[#5e6473]">
              Organiser: <strong className="text-[#111319]" data-testid="pay-payee">{payeeName}</strong> · UPI ID:{" "}
              <span className="font-mono font-bold text-[#111319]" data-testid="pay-upi-id-value">{upiId}</span>
            </p>

            <SecondaryButton
              className="min-h-12 w-full border-[#5b3df5] bg-white text-base font-extrabold text-[#4328d6] hover:bg-[#efeafe]"
              onClick={() => void handleCopy("amount", amountCopyText)}
              data-testid="wizard-copy-amount-btn"
            >
              {copyStatus === "copied" && copiedTarget === "amount"
                ? `Amount ${amountCopyText} copied ✓`
                : `Copy Amount (${amountDisplay})`}
            </SecondaryButton>

            {copyStatus === "copied" && copiedTarget === "amount" ? (
              <p
                className="rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-900"
                role="status"
                data-testid="wizard-amount-copied-confirm"
              >
                Exact amount {amountCopyText} copied! Paste or type it in your UPI app.
              </p>
            ) : null}

            {copyStatus === "failed" && copiedTarget === "amount" ? (
              <div
                className="space-y-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-left text-xs text-amber-950"
                role="alert"
                data-testid="wizard-clipboard-fallback"
              >
                <p className="font-bold">Clipboard access is blocked. Copy exact amount manually:</p>
                <input
                  readOnly
                  value={amountCopyText}
                  onClick={(e) => e.currentTarget.select()}
                  aria-label="Exact amount for manual copy"
                  data-testid="wizard-manual-copy-input"
                  className="min-h-11 w-full rounded-lg border border-amber-300 bg-white px-3 font-mono text-sm font-bold text-[#111319]"
                />
              </div>
            ) : null}
          </div>

          <div
            className="rounded-2xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-950"
            data-testid="wizard-amount-instruction"
          >
            <p className="font-extrabold">Enter this exact amount manually in your UPI app</p>
            <p className="mt-1">
              Type or paste exactly <strong>{amountCopyText}</strong> ({amountDisplay}). Do not round or change the amount.
            </p>
          </div>
        </div>
      ) : null}

      {/* Step 4 — Verify and pay */}
      {step === 4 ? (
        <div className="space-y-4" data-testid="wizard-panel-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#e4e6f0] bg-[#f9f9fd] px-3.5 py-2.5 text-xs">
            <span>
              Pay <strong className="text-[#111319]" data-testid="pay-amount">{amountDisplay}</strong> to{" "}
              <strong className="text-[#111319]" data-testid="pay-payee">{payeeName}</strong>
            </span>
            <span className="font-mono font-bold text-[#5e6473]" data-testid="pay-upi-id-value">
              {upiId}
            </span>
          </div>

          <div
            className="space-y-2.5 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950"
            data-testid="wizard-verify-checklist"
          >
            <p className="text-sm font-extrabold">Before entering your UPI PIN, verify all three details:</p>
            <ul className="list-disc space-y-1.5 pl-5 font-medium" data-testid="pay-steps">
              {verifyChecklist.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
            <p className="pt-1 font-bold">
              Verify these in your UPI app, complete the payment with your UPI PIN, then tap Continue below.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <SecondaryButton
              className="min-h-11 w-full text-xs"
              onClick={() => void handleCopy("upi", upiId)}
              data-testid="wizard-step4-copy-upi"
            >
              {copyStatus === "copied" && copiedTarget === "upi" ? "UPI ID copied ✓" : "Copy UPI ID"}
            </SecondaryButton>
            <SecondaryButton
              className="min-h-11 w-full text-xs"
              onClick={() => void handleCopy("amount", amountCopyText)}
              data-testid="wizard-step4-copy-amount"
            >
              {copyStatus === "copied" && copiedTarget === "amount" ? "Amount copied ✓" : `Copy ${amountDisplay}`}
            </SecondaryButton>
          </div>

          {qrPayload ? (
            <details className="rounded-2xl border border-[#e4e6f0] bg-[#f9f9fd] p-3" data-testid="wizard-qr-alternative">
              <summary
                className="flex min-h-11 cursor-pointer items-center text-xs font-bold text-[#5b3df5]"
                data-testid="pay-qr-toggle"
              >
                Paying from another phone? Show QR
              </summary>
              <div className="mt-3 flex flex-col items-center gap-2">
                <QrImage payload={qrPayload} size={200} alt={`QR to pay ${amountDisplay}`} testId="pay-qr-mobile" />
                {qrNote ? <p className="text-center text-[11px] text-[#5e6473]">{qrNote}</p> : null}
              </div>
            </details>
          ) : null}

          <p className="rounded-xl bg-[#f6f7fb] px-3 py-2 text-[11px] text-[#5e6473]">
            NIGHTLIFEZ does not automatically detect or confirm UPI payments when you return from your UPI app.
          </p>
        </div>
      ) : null}

      {/* Step 5 — Return and submit payment reference */}
      {step === 5 ? (
        <div className="space-y-4" data-testid="wizard-panel-5">
          <div
            className="rounded-2xl border border-[#5b3df5]/30 bg-[#efeafe] p-3.5 text-xs text-[#311b92]"
            data-testid="wizard-return-instruction"
          >
            <p className="font-extrabold">Return to NIGHTLIFEZ &amp; submit your payment reference</p>
            <p className="mt-1">
              Find the 12-digit UTR / UPI transaction reference in your UPI app receipt and submit it below.
            </p>
          </div>

          <div className="rounded-2xl border border-[#e4e6f0] bg-[#f9f9fd] p-3.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-[#5e6473]">Expected amount</span>
              <span className="font-mono text-base font-black text-[#111319]" data-testid="pay-amount">
                {amountDisplay}
              </span>
            </div>
            <div className="mt-1 flex items-center justify-between gap-2">
              <span className="font-semibold text-[#5e6473]">Paid to</span>
              <span className="font-bold text-[#111319]" data-testid="pay-payee">
                {payeeName}
              </span>
            </div>
            <div className="mt-1 flex items-center justify-between gap-2">
              <span className="font-semibold text-[#5e6473]">Organiser UPI ID</span>
              <span className="font-mono font-bold text-[#111319]" data-testid="pay-upi-id-value">
                {upiId}
              </span>
            </div>
            <div className="mt-1 flex items-center justify-between gap-2">
              <span className="font-semibold text-[#5e6473]">Reference</span>
              <span className="font-mono font-bold text-[#111319]" data-testid="wizard-expected-ref">
                {referenceCode}
              </span>
            </div>
          </div>

          {step5Form}

          <p className="rounded-xl bg-[#f6f7fb] px-3 py-2 text-[11px] text-[#5e6473]" data-testid="wizard-pending-notice">
            Payment remains pending until the organiser independently confirms actual bank credit. Your ticket, membership
            or trip seat is issued only after organiser verification.
          </p>
        </div>
      ) : null}

      {/* Sticky bottom Continue / Back actions */}
      <div
        className="sticky bottom-2 z-10 rounded-2xl border border-[#e4e6f0] bg-white/95 p-2.5 shadow-lg backdrop-blur"
        data-testid="wizard-sticky-actions"
      >
        {step === 1 ? (
          <PrimaryButton onClick={() => goToStep(2)} data-testid="wizard-continue-btn">
            Continue
          </PrimaryButton>
        ) : step >= 2 && step <= 4 ? (
          <div className="flex gap-2">
            <SecondaryButton
              className="min-h-14 shrink-0 px-4"
              onClick={() => goToStep(step - 1)}
              data-testid="wizard-back-btn"
            >
              Back
            </SecondaryButton>
            <PrimaryButton className="flex-1" onClick={() => goToStep(step + 1)} data-testid="wizard-continue-btn">
              {step === 4 ? "I've paid — Continue" : "Continue"}
            </PrimaryButton>
          </div>
        ) : (
          <SecondaryButton className="min-h-12 w-full" onClick={() => goToStep(4)} data-testid="wizard-back-btn">
            Back to verification checklist
          </SecondaryButton>
        )}
      </div>
    </div>
  );
}
