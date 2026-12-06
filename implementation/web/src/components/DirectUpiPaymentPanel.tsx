"use client";

import QRCode from "qrcode";
import { useEffect, useRef, useState } from "react";
import {
  formatExactInr,
  type DirectUpiPaymentInstructions,
  type DirectUpiPaymentStatus
} from "@nightlifez/shared";
import {
  androidAppLaunchUrl,
  appLaunchAnnouncement,
  bankLimitHelp,
  canLaunchUpiApps,
  canOfferSavedQr,
  canSubmitUtr,
  checkUtrInput,
  directUpiSteps,
  looksLikeUpiTransactionId,
  paymentStatusCopy,
  primaryCopyAction,
  RETURN_TO_TAB_UTR_HINT,
  UPI_APP_LAUNCHERS,
  type DirectUpiTone,
  type PrimaryCopyStep,
  type UpiLaunchApp
} from "@/lib/directUpiUi";

/**
 * Phase 1 Direct Organiser UPI payment panel, shared by every paid checkout
 * (event tickets, Exclusive Access passes, trip advances).
 *
 * Mobile: copy-first ("Copy UPI ID & Amount", then pay via "Pay to UPI ID" in any
 * UPI app), with an optional QR to save or share. On Android, app buttons copy the
 * UPI ID and open the chosen UPI app on its home screen through a plain launcher
 * intent that carries no payment data. Desktop: a large scannable QR plus copy
 * controls. There is deliberately no `upi://` payment link (NPCI OC-76A blocks them
 * to this payee). Nothing here can confirm a payment: only the organiser can, after
 * checking their bank account.
 */
export interface DirectUpiPaymentPanelProps {
  instructions: DirectUpiPaymentInstructions;
  status: DirectUpiPaymentStatus;
  /** Noun for what the buyer receives, e.g. "tickets", "Exclusive Access pass", "trip seat". */
  productNoun: string;
  submittedUtr?: string | null;
  rejectionReason?: string | null;
  /** Submits the buyer's UTR; throw an Error with a user-facing message on failure. */
  onSubmitUtr: (utr: string) => Promise<void>;
  testIdPrefix?: string;
}

const TONE_CLASSES: Record<DirectUpiTone, string> = {
  pending: "border-amber-300 bg-amber-50 text-amber-900",
  review: "border-indigo-300 bg-indigo-50 text-indigo-900",
  success: "border-emerald-300 bg-emerald-50 text-emerald-900",
  error: "border-red-300 bg-red-50 text-red-900",
  muted: "border-slate-300 bg-slate-50 text-slate-700"
};

async function writeClipboard(value: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch {
    // fall through to the legacy path (some in-app browsers block the async API)
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = value;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export function DirectUpiPaymentPanel({
  instructions: i,
  status,
  productNoun,
  submittedUtr,
  rejectionReason,
  onSubmitUtr,
  testIdPrefix = "upi"
}: DirectUpiPaymentPanelProps) {
  const t = (id: string) => `${testIdPrefix}-${id}`;
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [copyStep, setCopyStep] = useState<PrimaryCopyStep>("UPI_ID");
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [showMobileQr, setShowMobileQr] = useState(false);
  const [utr, setUtr] = useState("");
  const [utrError, setUtrError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitMessage, setSubmitMessage] = useState<string | null>(null);
  // Android app launch: decided after mount from the user agent (avoids an SSR mismatch).
  const [canLaunchApps, setCanLaunchApps] = useState(false);
  const [launchHint, setLaunchHint] = useState<string | null>(null);
  const [showReturnHint, setShowReturnHint] = useState(false);
  const awaitingReturn = useRef(false);
  const leftTab = useRef(false);
  const utrInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setCanLaunchApps(canLaunchUpiApps(navigator.userAgent));
  }, []);

  // After an app-launch tap, when the buyer comes back to this tab, bring the UTR field into
  // view and focus it. Nothing is submitted and the clipboard is never read.
  useEffect(() => {
    function focusUtrOnReturn() {
      awaitingReturn.current = false;
      leftTab.current = false;
      setShowReturnHint(true);
      const el = utrInputRef.current;
      if (el) {
        el.scrollIntoView({ block: "center", behavior: "smooth" });
        el.focus({ preventScroll: true });
      }
    }
    function onVisibilityChange() {
      if (!awaitingReturn.current) return;
      if (document.visibilityState === "hidden") {
        leftTab.current = true;
      } else if (document.visibilityState === "visible" && leftTab.current) {
        focusUtrOnReturn();
      }
    }
    function onPageShow(e: PageTransitionEvent) {
      if (awaitingReturn.current && e.persisted) focusUtrOnReturn();
    }
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    QRCode.toDataURL(i.qrPayload, { width: 560, margin: 2, errorCorrectionLevel: "M" })
      .then((url) => {
        if (!cancelled) setQrDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setQrDataUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [i.qrPayload]);

  const statusCopy = paymentStatusCopy(status, productNoun);
  const amount = formatExactInr(i.amountInr);
  const primary = primaryCopyAction(copyStep, i);
  const claimable = canSubmitUtr(status);
  const savedQrAllowed = canOfferSavedQr(i.amountInr);
  const limitHelp = bankLimitHelp(i);

  async function copyField(field: string, value: string, label: string) {
    const ok = await writeClipboard(value);
    setCopiedField(ok ? field : null);
    setAnnouncement(ok ? `${label} copied.` : `Could not copy. Select and copy the ${label} manually.`);
    if (ok) setTimeout(() => setCopiedField((prev) => (prev === field ? null : prev)), 2500);
  }

  async function handlePrimaryCopy() {
    if (primary.value === null) {
      setCopyStep(primary.next);
      return;
    }
    const ok = await writeClipboard(primary.value);
    if (ok) {
      setCopyStep(primary.next);
      setAnnouncement(primary.announcement);
    } else {
      setAnnouncement("Could not copy automatically. Use the copy buttons or copy the details manually.");
    }
  }

  /**
   * Copies the UPI ID, then opens the chosen UPI app on its home screen, in the same tap.
   * The launch URL is a plain Android launcher intent: it carries no payee, amount or UPI ID.
   */
  async function handleAppLaunch(app: UpiLaunchApp, label: string) {
    const copied = await writeClipboard(i.upiId);
    if (!copied) {
      const msg = `Couldn't copy the UPI ID automatically. Copy it from the details above, then open ${label}.`;
      setLaunchHint(msg);
      setAnnouncement(msg);
      return;
    }
    const hint = appLaunchAnnouncement(app, i);
    setLaunchHint(hint);
    setAnnouncement(hint);
    awaitingReturn.current = true;
    leftTab.current = false;
    const launchUrl = androidAppLaunchUrl(app);
    window.location.assign(launchUrl);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const checked = checkUtrInput(utr);
    if (!checked.ok) {
      setUtrError(checked.error);
      return;
    }
    setUtrError(null);
    setSubmitting(true);
    setSubmitMessage(null);
    try {
      await onSubmitUtr(checked.utr);
      setSubmitMessage("UTR submitted. The organiser will verify the credit in their bank account.");
      setUtr("");
    } catch (err) {
      setUtrError(err instanceof Error ? err.message : "Could not submit the UTR.");
    } finally {
      setSubmitting(false);
    }
  }

  const copyBtn =
    "inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-lg border border-[#5b3df5]/30 bg-white px-2.5 py-1 text-[11px] font-bold text-[#4328d6] hover:bg-[#f1edff] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#5b3df5]";

  const qrImage = (size: string, testId: string) =>
    qrDataUrl ? (
      <img
        src={qrDataUrl}
        alt={`UPI QR code: pay ${amount} to ${i.payeeName} (${i.upiId})`}
        data-testid={testId}
        className={`${size} rounded-xl bg-white`}
      />
    ) : (
      <div className={`${size} flex items-center justify-center rounded-xl bg-white text-[11px] text-[#5e6473]`}>
        Generating QR…
      </div>
    );

  return (
    <section
      className="mt-4 rounded-2xl border border-[#e4e6f0] bg-white p-4 sm:p-5"
      data-testid={t("payment-panel")}
      data-payment-status={status}
      aria-labelledby={t("payment-heading")}
    >
      <div className={`rounded-xl border px-3 py-2 text-xs ${TONE_CLASSES[statusCopy.tone]}`} data-testid={t("status")}>
        <p className="font-extrabold">{statusCopy.label}</p>
        <p className="mt-0.5">{statusCopy.message}</p>
        {status === "AWAITING_ORGANISER_VERIFICATION" && submittedUtr ? (
          <p className="mt-1 font-mono text-[11px]" data-testid={t("submitted-utr")}>
            Submitted UTR: {submittedUtr}
          </p>
        ) : null}
        {status === "REJECTED" && rejectionReason ? (
          <p className="mt-1 text-[11px]">Reason: {rejectionReason}</p>
        ) : null}
      </div>

      {status === "PENDING_PAYMENT" || status === "AWAITING_ORGANISER_VERIFICATION" ? (
        <>
          <h3 id={t("payment-heading")} className="mt-4 text-base font-extrabold text-[#111319]">
            Pay <span data-testid={t("amount-display")}>{amount}</span> directly to the organiser
          </h3>
          <p className="mt-0.5 text-xs text-[#5e6473]">
            Money goes straight to the organiser&apos;s UPI account. NIGHTLIFEZ does not collect or hold it.
          </p>

          <dl className="mt-3 divide-y divide-[#eef0f6] rounded-xl border border-[#e4e6f0] text-sm">
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 px-3 py-2.5">
              <dt className="text-xs font-semibold text-[#5e6473]">Pay to</dt>
              <dd className="text-right font-bold text-[#111319]" data-testid={t("payee-display")}>
                {i.payeeName}
              </dd>
              <p className="basis-full text-[11px] text-[#5e6473]" data-testid={t("payee-name-hint")}>
                Your UPI app may show the account holder&apos;s name instead.
              </p>
            </div>
            <div className="flex items-center justify-between gap-3 px-3 py-2.5">
              <dt className="text-xs font-semibold text-[#5e6473]">UPI ID</dt>
              <dd className="flex min-w-0 items-center gap-2">
                {/* Never truncate: the buyer must be able to read and check the whole UPI ID. */}
                <span className="break-all text-right font-mono font-bold text-[#111319]" data-testid={t("vpa-display")}>
                  {i.upiId}
                </span>
                <button
                  type="button"
                  className={copyBtn}
                  onClick={() => void copyField("upi", i.upiId, "UPI ID")}
                  data-testid={t("copy-vpa-btn")}
                  aria-label={`Copy UPI ID ${i.upiId}`}
                >
                  {copiedField === "upi" ? "Copied ✓" : "Copy"}
                </button>
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3 px-3 py-2.5">
              <dt className="text-xs font-semibold text-[#5e6473]">Exact amount</dt>
              <dd className="flex items-center gap-2">
                <span className="font-mono text-base font-extrabold text-[#111319]" data-testid={t("amount-text")}>
                  {amount}
                </span>
                <button
                  type="button"
                  className={copyBtn}
                  onClick={() => void copyField("amount", i.amountText, "amount")}
                  data-testid={t("copy-amount-btn")}
                  aria-label={`Copy amount ${i.amountText}`}
                >
                  {copiedField === "amount" ? "Copied ✓" : "Copy"}
                </button>
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3 px-3 py-2.5">
              <dt className="text-xs font-semibold text-[#5e6473]">Payment reference</dt>
              <dd className="flex items-center gap-2">
                <span className="font-mono font-bold text-[#111319]" data-testid={t("ref-display")}>
                  {i.referenceCode}
                </span>
                <button
                  type="button"
                  className={copyBtn}
                  onClick={() => void copyField("ref", i.referenceCode, "payment reference")}
                  data-testid={t("copy-ref-btn")}
                  aria-label={`Copy payment reference ${i.referenceCode}`}
                >
                  {copiedField === "ref" ? "Copied ✓" : "Copy"}
                </button>
              </dd>
            </div>
            {i.payByIso && status === "PENDING_PAYMENT" ? (
              <div className="flex items-center justify-between gap-3 px-3 py-2.5">
                <dt className="text-xs font-semibold text-[#5e6473]">Submit your UTR by</dt>
                <dd className="text-right text-xs font-bold text-[#92400e]" data-testid={t("pay-by")}>
                  {new Date(i.payByIso).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}
                </dd>
              </div>
            ) : null}
          </dl>

          {/* Phone / touch tablet (any orientation): copy-first manual "Pay to UPI ID" */}
          <div className="mt-4 pay-desktop:hidden" data-testid={t("mobile-layout")}>
            <p className="mb-2 text-xs font-extrabold text-[#111319]" data-testid={t("mobile-primary-heading")}>
              Pay from this phone: use &ldquo;Pay to UPI ID&rdquo; in your UPI app
            </p>
            {canLaunchApps ? (
              <div className="mb-4" data-testid={t("app-launch")}>
                <p className="text-lg font-extrabold text-[#111319]" data-testid={t("app-launch-heading")}>
                  Pay {amount} with
                </p>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  {UPI_APP_LAUNCHERS.map((app) => (
                    <button
                      key={app.id}
                      type="button"
                      onClick={() => void handleAppLaunch(app.id, app.label)}
                      data-testid={t(`app-launch-${app.id}`)}
                      data-package={app.androidPackage}
                      className="min-h-12 rounded-xl border border-[#5b3df5]/40 bg-white px-3 py-3 text-sm font-extrabold text-[#111319] shadow-sm hover:bg-[#f1edff] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#5b3df5]"
                    >
                      {app.label}
                    </button>
                  ))}
                </div>
                {launchHint ? (
                  <p
                    className="mt-2 rounded-lg bg-[#f1edff] px-3 py-2 text-xs font-semibold text-[#2b1a8f]"
                    data-testid={t("app-launch-hint")}
                  >
                    {launchHint}
                  </p>
                ) : null}
                <p className="mt-4 text-xs font-extrabold text-[#111319]" data-testid={t("other-app-heading")}>
                  Other UPI app? Copy the details
                </p>
              </div>
            ) : null}
            <button
              type="button"
              onClick={() => void handlePrimaryCopy()}
              data-testid={t("primary-copy-btn")}
              data-copy-step={copyStep}
              className="w-full rounded-xl bg-[#5b3df5] px-4 py-3.5 text-sm font-extrabold text-white shadow-sm hover:bg-[#4b2fe0] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#5b3df5] focus-visible:ring-offset-2"
            >
              {primary.label}
            </button>
            <p className="mt-1.5 text-center text-[11px] text-[#5e6473]">
              Tap once for the UPI ID, again for the exact amount. Then pay in any UPI app.
            </p>
            <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-xs text-[#111319]" data-testid={t("mobile-steps")}>
              {directUpiSteps("mobile", i).map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ol>
            <button
              type="button"
              onClick={() => setShowMobileQr((v) => !v)}
              aria-expanded={showMobileQr}
              data-testid={t("mobile-qr-toggle")}
              className="mt-3 inline-flex min-h-11 items-center text-xs font-bold text-[#4328d6] underline"
            >
              {showMobileQr ? "Hide QR code" : "Paying from another phone? Show QR code"}
            </button>
            {showMobileQr ? (
              <div className="mt-2 flex flex-col items-center gap-2 rounded-xl border border-[#e4e6f0] bg-[#f6f7fb] p-3">
                {qrImage("h-56 w-56", t("mobile-qr-img"))}
                {qrDataUrl && savedQrAllowed ? (
                  <a
                    href={qrDataUrl}
                    download={`NIGHTLIFEZ-${i.referenceCode}-UPI-QR.png`}
                    data-testid={t("save-qr-link")}
                    className="inline-flex min-h-11 items-center rounded-lg border border-[#e4e6f0] bg-white px-3 py-1.5 text-xs font-bold text-[#111319]"
                  >
                    Save QR image
                  </a>
                ) : null}
                {savedQrAllowed ? (
                  <p className="text-center text-[11px] text-[#5e6473]" data-testid={t("mobile-qr-note")}>
                    Scan this QR from a different phone: a phone can&apos;t scan its own screen. Some UPI apps can scan a
                    QR saved in your photo gallery; not all can. If yours can&apos;t, use &ldquo;Pay to UPI ID&rdquo; with
                    the details above.
                  </p>
                ) : (
                  <p className="text-center text-[11px] text-[#5e6473]" data-testid={t("mobile-qr-note")}>
                    Scan this QR live from a different phone: a phone can&apos;t scan its own screen. UPI apps refuse a
                    QR saved to your gallery for amounts above ₹2,000, so don&apos;t save it. If you can&apos;t scan it
                    live, use &ldquo;Pay to UPI ID&rdquo; with the details above.
                  </p>
                )}
              </div>
            ) : null}
          </div>

          {/* Desktop / laptop (wide screen + mouse or trackpad): large QR to scan with a phone, plus copy controls */}
          <div className="mt-4 hidden gap-5 pay-desktop:flex" data-testid={t("desktop-layout")}>
            <div className="shrink-0 rounded-2xl border border-[#e4e6f0] bg-[#f6f7fb] p-3 text-center">
              {qrImage("h-64 w-64", t("qr-img"))}
              <p className="mt-2 text-[11px] font-semibold text-[#5e6473]">Scan with any UPI app</p>
            </div>
            <div>
              <ol className="list-decimal space-y-1.5 pl-5 text-xs text-[#111319]" data-testid={t("desktop-steps")}>
                {directUpiSteps("desktop", i).map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ol>
              <p className="mt-2 text-[11px] text-[#5e6473]" data-testid={t("desktop-manual-fallback")}>
                Can&apos;t scan? In your UPI app choose &ldquo;Pay to UPI ID&rdquo;, enter the UPI ID above, check the
                payee name, enter exactly {amount} and add {i.referenceCode} in the note.
              </p>
            </div>
          </div>

          <details
            className="mt-3 rounded-xl border border-amber-200 bg-amber-50 text-xs text-amber-950"
            data-testid={t("bank-limit-help")}
          >
            <summary className="flex min-h-11 cursor-pointer items-center px-3 font-bold">{limitHelp.title}</summary>
            <ul className="list-disc space-y-1 px-3 pb-3 pl-7">
              {limitHelp.points.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          </details>

          {i.organiserInstructions ? (
            <p className="mt-3 rounded-lg bg-[#f6f7fb] px-3 py-2 text-xs text-[#5e6473]">
              <span className="font-bold text-[#111319]">Organiser note: </span>
              {i.organiserInstructions}
            </p>
          ) : null}
        </>
      ) : null}

      {claimable ? (
        <form onSubmit={handleSubmit} className="mt-4 space-y-2 border-t border-[#eef0f6] pt-3" noValidate>
          <label className="block text-xs font-bold text-[#111319]" htmlFor={t("utr-input")}>
            {status === "AWAITING_ORGANISER_VERIFICATION" ? "Correct your UTR (only if you entered it wrongly)" : "UPI transaction reference (UTR)"}
          </label>
          {showReturnHint ? (
            <p id={t("utr-return-hint")} className="text-xs font-semibold text-[#2b1a8f]" data-testid={t("utr-return-hint")}>
              {RETURN_TO_TAB_UTR_HINT}
            </p>
          ) : null}
          <input
            ref={utrInputRef}
            id={t("utr-input")}
            type="text"
            inputMode="numeric"
            autoComplete="off"
            value={utr}
            onChange={(e) => setUtr(e.target.value)}
            placeholder="12-digit UTR, e.g. 412983746512"
            // The server accepts 6–64 characters; a hard 12-character cap would silently cut a
            // pasted ID that contains spaces, so length is only a soft hint below.
            maxLength={64}
            aria-invalid={Boolean(utrError)}
            aria-describedby={utrError ? t("utr-error") : showReturnHint ? t("utr-return-hint") : undefined}
            data-testid={t("utr-input")}
            className="min-h-11 w-full rounded-xl border border-[#e4e6f0] bg-white px-3 py-2.5 font-mono text-sm text-[#111319]"
          />
          {utr.trim() && !utrError && !looksLikeUpiTransactionId(utr) ? (
            <p className="text-[11px] text-[#92400e]" data-testid={t("utr-length-hint")}>
              UPI transaction IDs are usually 12 digits. Check you copied the UPI transaction ID, not an order ID.
            </p>
          ) : null}
          {utrError ? (
            <p id={t("utr-error")} role="alert" className="text-xs font-semibold text-red-700" data-testid={t("utr-error")}>
              {utrError}
            </p>
          ) : null}
          <button
            type="submit"
            disabled={submitting}
            data-testid={t("submit-utr-btn")}
            className="min-h-11 w-full rounded-xl bg-[#111319] px-4 py-3 text-sm font-extrabold text-white hover:bg-[#2a2e39] disabled:opacity-60 sm:w-auto"
          >
            {submitting ? "Submitting…" : "I've paid — submit UTR"}
          </button>
          {submitMessage ? (
            <p className="text-xs font-semibold text-emerald-800" data-testid={t("submit-message")}>
              {submitMessage}
            </p>
          ) : null}
          <p className="text-[11px] text-[#5e6473]">
            Opening a UPI app, scanning the QR or submitting a UTR does not confirm your booking. Your {productNoun} is
            issued only after the organiser confirms the money reached their bank account.
          </p>
        </form>
      ) : null}

      <p className="sr-only" aria-live="polite" data-testid={t("live-region")}>
        {announcement}
      </p>
    </section>
  );
}
