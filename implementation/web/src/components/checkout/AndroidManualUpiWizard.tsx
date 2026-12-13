"use client";

import { useEffect, useState, type ReactNode } from "react";
import { formatExactInr } from "@nightlifez/shared";
import {
  ANDROID_WIZARD_STEPS,
  buildManualPayInstructions,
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
  step4Form: ReactNode;
  testIdPrefix?: string;
}

/**
 * Step-by-step 4-step manual UPI checkout wizard for Android mobile browsers.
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
  step4Form,
  testIdPrefix = "wizard"
}: AndroidManualUpiWizardProps) {
  const [step, setStep] = useState<AndroidUpiWizardStep>(() => readStoredWizardStep(scope, referenceCode));
  const [copyStatus, setCopyStatus] = useState<"idle" | "copied" | "failed">("idle");
  const [copiedLabel, setCopiedLabel] = useState<string>("UPI ID");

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

  async function handleCopy(value: string, label: string) {
    setCopiedLabel(label);
    const ok = await copyToClipboardWithFallback(value);
    setCopyStatus(ok ? "copied" : "failed");
  }

  const amountDisplay = formatExactInr(amountInr);
  const currentMeta = ANDROID_WIZARD_STEPS[step - 1];
  const instructions = buildManualPayInstructions({
    upiId,
    payeeName,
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
      {/* Progress stepper: 4 clear steps */}
      <div className="rounded-2xl border border-[#e4e6f0] bg-[#f9f9fd] p-3" data-testid={tid("stepper")}>
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="font-extrabold text-[#5b3df5]" data-testid="wizard-step-label">
            Step {step} of 4 · {currentMeta.title}
          </span>
          <span className="font-mono text-[11px] font-bold text-[#5e6473]">Manual UPI</span>
        </div>
        <ol className="mt-2.5 grid grid-cols-4 gap-1.5" aria-label="Checkout progress">
          {ANDROID_WIZARD_STEPS.map((s) => {
            const active = s.step === step;
            const done = s.step < step;
            return (
              <li
                key={s.step}
                aria-current={active ? "step" : undefined}
                data-testid={`wizard-step-${s.step}`}
                data-step-state={active ? "active" : done ? "done" : "pending"}
                className={`rounded-xl border px-1.5 py-2 text-center transition-colors ${
                  active
                    ? "border-[#5b3df5] bg-[#efeafe] text-[#4328d6]"
                    : done
                    ? "border-emerald-300 bg-emerald-50 text-emerald-900"
                    : "border-[#e4e6f0] bg-white text-[#5e6473]"
                }`}
              >
                <span className="block text-[10px] font-black leading-none">{done ? "✓" : s.step}</span>
                <span className="mt-1 block truncate text-[11px] font-bold leading-tight">{s.shortLabel}</span>
              </li>
            );
          })}
        </ol>
      </div>

      {/* Step 1 — Review payment */}
      {step === 1 ? (
        <div className="space-y-4" data-testid="wizard-panel-1">
          <div className="rounded-2xl border border-[#e4e6f0] bg-white p-4 text-center shadow-xs">
            <p className="text-xs font-semibold uppercase tracking-wide text-[#5e6473]">Total payable amount</p>
            <p className="mt-1 text-4xl font-black tracking-tight text-[#111319]" data-testid="pay-amount">
              {amountDisplay}
            </p>
            <p className="mt-2 text-sm text-[#5e6473]">
              Organiser / Payee:{" "}
              <span className="font-extrabold text-[#111319]" data-testid="pay-payee">
                {payeeName}
              </span>
            </p>
            {holdSlot ? <div className="mt-2">{holdSlot}</div> : null}
          </div>

          <dl className="divide-y divide-[#eef0f6] rounded-2xl border border-[#e4e6f0] bg-[#f9f9fd] text-sm">
            <div className="flex items-start justify-between gap-3 px-3.5 py-2.5">
              <dt className="text-xs font-semibold text-[#5e6473]">Booking item</dt>
              <dd className="text-right text-xs font-bold text-[#111319]">
                {title}
                {subtitle ? <span className="block font-normal text-[#5e6473]">{subtitle}</span> : null}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
              <dt className="text-xs font-semibold text-[#5e6473]">Reference</dt>
              <dd className="font-mono text-xs font-extrabold text-[#111319]" data-testid="wizard-review-ref">
                {referenceCode}
              </dd>
            </div>
          </dl>

          <div className="rounded-2xl border border-[#e4e6f0] bg-[#f6f7fb] p-3.5 text-xs text-[#111319]" data-testid="wizard-review-instructions">
            <p className="font-extrabold">How payment works on Android:</p>
            <p className="mt-1 text-[#5e6473]">
              Tap <strong>Continue</strong> to copy the organiser&apos;s UPI ID, pay <strong>{amountDisplay}</strong> manually
              inside your UPI app, then return here to submit your payment reference (UTR). Your booking stays pending
              until the organiser verifies bank credit.
            </p>
          </div>
          {organiserNote ? (
            <p className="rounded-xl bg-[#f6f7fb] px-3 py-2 text-xs text-[#5e6473]">
              <span className="font-bold text-[#111319]">Organiser note: </span>
              {organiserNote}
            </p>
          ) : null}
        </div>
      ) : null}

      {/* Step 2 — Copy organiser UPI ID */}
      {step === 2 ? (
        <div className="space-y-4" data-testid="wizard-panel-2">
          <div className="rounded-2xl border border-[#5b3df5]/30 bg-[#f9f9fd] p-4 space-y-3">
            <div>
              <p className="text-xs font-semibold text-[#5e6473]">Server-verified organiser UPI ID</p>
              <p
                className="mt-1 break-all select-all rounded-xl border border-[#e4e6f0] bg-white px-3.5 py-3 font-mono text-lg font-black text-[#111319]"
                data-testid="pay-upi-id-value"
              >
                {upiId}
              </p>
            </div>
            <p className="text-xs text-[#5e6473]">
              Payee name: <strong className="text-[#111319]" data-testid="pay-payee">{payeeName}</strong> · Amount:{" "}
              <strong className="text-[#111319]" data-testid="pay-amount">{amountDisplay}</strong>
            </p>

            <SecondaryButton
              className="min-h-12 w-full border-[#5b3df5] bg-white text-base font-extrabold text-[#4328d6] hover:bg-[#efeafe]"
              onClick={() => void handleCopy(upiId, "UPI ID")}
              data-testid="wizard-copy-upi-btn"
            >
              {copyStatus === "copied" && copiedLabel === "UPI ID" ? "UPI ID copied ✓" : "Copy UPI ID"}
            </SecondaryButton>

            {copyStatus === "copied" ? (
              <p
                className="rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-900"
                role="status"
                data-testid="wizard-copied-confirm"
              >
                {copiedLabel} copied! Keep it ready to paste under &ldquo;Pay to UPI ID&rdquo;.
              </p>
            ) : null}

            {copyStatus === "failed" ? (
              <div
                className="space-y-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950"
                role="alert"
                data-testid="wizard-clipboard-fallback"
              >
                <p className="font-bold">Clipboard access is blocked. Copy manually below:</p>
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

          <div
            className="rounded-2xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-950"
            data-testid="wizard-payee-warning"
          >
            <p className="font-extrabold">Verify the payee name in your UPI app</p>
            <p className="mt-1">
              When pasting this UPI ID, make sure your UPI app shows <strong>{payeeName}</strong> before you enter your
              UPI PIN.
            </p>
          </div>
        </div>
      ) : null}

      {/* Step 3 — Pay manually */}
      {step === 3 ? (
        <div className="space-y-4" data-testid="wizard-panel-3">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#e4e6f0] bg-[#f9f9fd] px-3.5 py-2.5 text-xs">
            <span>
              Pay <strong className="text-[#111319]" data-testid="pay-amount">{amountDisplay}</strong> to{" "}
              <strong className="text-[#111319]" data-testid="pay-payee">{payeeName}</strong>
            </span>
            <span className="font-mono font-bold text-[#5e6473]">{upiId}</span>
          </div>

          <ol
            className="list-decimal space-y-2 rounded-2xl border border-[#e4e6f0] bg-white p-4 pl-8 text-sm text-[#111319]"
            data-testid="pay-steps"
          >
            {instructions.map((line) => (
              <li key={line} className="leading-snug">
                {line}
              </li>
            ))}
          </ol>

          <div className="grid grid-cols-2 gap-2">
            <SecondaryButton
              className="min-h-11 w-full text-xs"
              onClick={() => void handleCopy(upiId, "UPI ID")}
              data-testid="wizard-step3-copy-upi"
            >
              {copyStatus === "copied" && copiedLabel === "UPI ID" ? "UPI ID copied ✓" : "Copy UPI ID"}
            </SecondaryButton>
            <SecondaryButton
              className="min-h-11 w-full text-xs"
              onClick={() => void handleCopy(amountCopyText, "Exact amount")}
              data-testid="wizard-step3-copy-amount"
            >
              {copyStatus === "copied" && copiedLabel === "Exact amount"
                ? "Amount copied ✓"
                : `Copy ${amountDisplay}`}
            </SecondaryButton>
          </div>

          {copyStatus === "failed" ? (
            <div
              className="space-y-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950"
              role="alert"
              data-testid="wizard-clipboard-fallback"
            >
              <p className="font-bold">Automatic copy failed — select and copy manually:</p>
              <input
                readOnly
                value={copiedLabel === "Exact amount" ? amountCopyText : upiId}
                onClick={(e) => e.currentTarget.select()}
                aria-label="Manual copy fallback"
                data-testid="wizard-manual-copy-input"
                className="min-h-11 w-full rounded-lg border border-amber-300 bg-white px-3 font-mono text-sm font-bold text-[#111319]"
              />
            </div>
          ) : null}

          <div
            className="rounded-2xl border border-[#5b3df5]/30 bg-[#efeafe] p-3.5 text-xs text-[#311b92]"
            data-testid="wizard-return-instruction"
          >
            <p className="font-extrabold">Back to NIGHTLIFEZ after paying</p>
            <p className="mt-1">
              NIGHTLIFEZ will not auto-detect your payment. Once your UPI app shows the payment succeeded, return to this
              NIGHTLIFEZ tab and tap <strong>Continue</strong> below to submit your UTR.
            </p>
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
        </div>
      ) : null}

      {/* Step 4 — Submit payment reference */}
      {step === 4 ? (
        <div className="space-y-4" data-testid="wizard-panel-4">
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
              <span className="font-semibold text-[#5e6473]">Reference</span>
              <span className="font-mono font-bold text-[#111319]" data-testid="wizard-expected-ref">
                {referenceCode}
              </span>
            </div>
          </div>

          {step4Form}

          <p className="rounded-xl bg-[#f6f7fb] px-3 py-2 text-[11px] text-[#5e6473]" data-testid="wizard-pending-notice">
            Submitting your payment reference moves your booking to <strong>Pending organiser verification</strong>. Your
            ticket, membership or trip seat is issued only after the organiser verifies the credit in their bank account.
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
        ) : step === 2 ? (
          <div className="flex gap-2">
            <SecondaryButton className="min-h-14 shrink-0 px-4" onClick={() => goToStep(1)} data-testid="wizard-back-btn">
              Back
            </SecondaryButton>
            <PrimaryButton className="flex-1" onClick={() => goToStep(3)} data-testid="wizard-continue-btn">
              Continue
            </PrimaryButton>
          </div>
        ) : step === 3 ? (
          <div className="flex gap-2">
            <SecondaryButton className="min-h-14 shrink-0 px-4" onClick={() => goToStep(2)} data-testid="wizard-back-btn">
              Back
            </SecondaryButton>
            <PrimaryButton className="flex-1" onClick={() => goToStep(4)} data-testid="wizard-continue-btn">
              I&apos;ve paid — Continue
            </PrimaryButton>
          </div>
        ) : (
          <SecondaryButton className="min-h-12 w-full" onClick={() => goToStep(3)} data-testid="wizard-back-btn">
            Back to payment steps
          </SecondaryButton>
        )}
      </div>
    </div>
  );
}
