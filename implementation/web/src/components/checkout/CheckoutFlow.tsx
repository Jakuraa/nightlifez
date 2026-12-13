"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  CHECKOUT_HOLD_MINUTES,
  CHECKOUT_POLL_BUDGET_MS,
  nextCheckoutPollDelay,
  checkOptionalUtr,
  formatExactInr,
  type CheckoutKind,
  type CheckoutPayVariant,
  type CheckoutView
} from "@nightlifez/shared";
import { InlinePhoneOtpGate } from "@/components/InlinePhoneOtpGate";
import { DigitalTicket } from "@/components/ui/DigitalTicket";
import { isAndroidUserAgent, type CheckoutLaunchMethod } from "@/lib/upiLaunch";
import { AndroidManualUpiWizard } from "./AndroidManualUpiWizard";
import { CopyRow, PrimaryButton, QrImage, ScreenCard, SecondaryButton, formatClock, useCountdown } from "./ui";

/**
 * Steps 3–4 of the linear checkout, for one booking or pass request:
 *   PAY      exact amount, payee, the pay experiment, "I've paid"
 *   WAITING  "Waiting for organiser to confirm your payment", polled 10s→30s (backoff), paused when hidden
 *   result   ticket/pass with QR, or rejected / expired with "Try again"
 * Nothing on this screen confirms a payment. Only the organiser's Confirm does.
 */

type Loaded = { checkout: CheckoutView; variant: CheckoutPayVariant; launchMethod: CheckoutLaunchMethod };
type LoadState = { kind: "loading" } | { kind: "signin" } | { kind: "missing" } | { kind: "error"; message: string } | ({ kind: "ready" } & Loaded);

/** Amount as typed into a UPI app: "1200", or "1200.50" when there are paise. */
function upiAmountText(amountInr: number): string {
  return Number.isInteger(amountInr) ? String(amountInr) : amountInr.toFixed(2);
}

export function CheckoutFlow({ kind, id }: { kind: CheckoutKind; id: string }) {
  const [load, setLoad] = useState<LoadState>({ kind: "loading" });

  const refresh = useCallback(async () => {
    try {
      const res = await fetch(`/api/checkout/${kind}/${encodeURIComponent(id)}`, { cache: "no-store" });
      if (res.status === 401) return setLoad({ kind: "signin" });
      if (res.status === 404) return setLoad({ kind: "missing" });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error ?? "Could not load.");
      setLoad({ kind: "ready", checkout: json.checkout, variant: json.variant, launchMethod: json.launchMethod });
    } catch (err) {
      // Keep showing the last good screen on a transient poll failure.
      setLoad((prev) => (prev.kind === "ready" ? prev : { kind: "error", message: err instanceof Error ? err.message : "Could not load." }));
    }
  }, [kind, id]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const state = load.kind === "ready" ? load.checkout.state : null;

  // Waiting screen: poll from 10s, backing off ×1.5 to 30s; nothing while the tab is hidden
  // (one refresh on return, delay reset); stop for good after CHECKOUT_POLL_BUDGET_MS, then
  // the screen offers "Check again". Any state change (confirmed / rejected / expired)
  // unmounts this effect, so polling ends with the wait.
  const [pollStopped, setPollStopped] = useState(false);
  const [pollEpoch, setPollEpoch] = useState(0);
  useEffect(() => {
    if (state !== "WAITING") return;
    setPollStopped(false);
    const startedAt = Date.now();
    let timer: number | null = null;
    let delay: number | null = null;
    let alive = true;
    const clear = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = null;
    };
    const schedule = () => {
      clear();
      if (!alive || document.visibilityState !== "visible") return;
      const next = nextCheckoutPollDelay(delay);
      delay = next;
      if (Date.now() + next - startedAt > CHECKOUT_POLL_BUDGET_MS) {
        setPollStopped(true);
        return;
      }
      timer = window.setTimeout(() => {
        timer = null;
        void refresh().finally(schedule);
      }, next);
    };
    const onVis = () => {
      if (document.visibilityState === "visible") {
        if (Date.now() - startedAt > CHECKOUT_POLL_BUDGET_MS) return setPollStopped(true);
        delay = null;
        clear();
        void refresh().finally(schedule);
      } else clear();
    };
    schedule();
    document.addEventListener("visibilitychange", onVis);
    return () => {
      alive = false;
      clear();
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [state, refresh, pollEpoch]);
  const checkAgain = useCallback(() => {
    void refresh();
    setPollEpoch((n) => n + 1);
  }, [refresh]);

  if (load.kind === "loading") {
    return (
      <ScreenCard testId="checkout-loading">
        <p className="text-center text-sm text-[#5e6473]">Loading…</p>
      </ScreenCard>
    );
  }
  if (load.kind === "signin") {
    return (
      <ScreenCard testId="checkout-signin">
        <h1 className="text-xl font-extrabold text-[#111319]">Sign in to see your booking</h1>
        <InlinePhoneOtpGate
          title="Verify your mobile number"
          subtitle="Use the number you booked with."
          actionLabel="Continue"
          verifiedUser={null}
          onVerified={() => void refresh()}
          compact
          testIdPrefix="checkout-otp"
        />
      </ScreenCard>
    );
  }
  if (load.kind === "missing" || load.kind === "error") {
    return (
      <ScreenCard testId="checkout-missing">
        <h1 className="text-xl font-extrabold text-[#111319]">We couldn&apos;t find this booking</h1>
        <p className="text-sm text-[#5e6473]">{load.kind === "error" ? load.message : "It may belong to another account."}</p>
        <Link prefetch={false} href="/bookings" className="flex min-h-11 items-center justify-center text-sm font-bold text-[#5b3df5] underline">
          Go to My bookings
        </Link>
      </ScreenCard>
    );
  }

  const c = load.checkout;
  if (c.state === "PAY") {
    return <PayScreen checkout={c} variant={load.variant} launchMethod={load.launchMethod} onChanged={refresh} />;
  }
  if (c.state === "WAITING") return <WaitingScreen checkout={c} pollStopped={pollStopped} onCheckAgain={checkAgain} />;
  if (c.state === "CONFIRMED") return <DigitalTicket checkout={c} />;
  return <EndedScreen checkout={c} />;
}

function Summary({ checkout: c }: { checkout: CheckoutView }) {
  return (
    <div>
      <p className="text-sm font-bold text-[#111319]">{c.title}</p>
      {c.subtitle ? <p className="text-xs text-[#5e6473]">{c.subtitle}</p> : null}
      <p className="mt-1 text-xs text-[#5e6473]">
        Reference <span className="font-mono font-bold text-[#111319]" data-testid="checkout-ref">{c.referenceCode}</span>
      </p>
    </div>
  );
}

function PayScreen({
  checkout: c,
  variant: _variant,
  launchMethod: _launchMethod,
  onChanged
}: {
  checkout: CheckoutView;
  variant: CheckoutPayVariant;
  launchMethod: CheckoutLaunchMethod;
  onChanged: () => Promise<void>;
}) {
  const left = useCountdown(c.holdExpiresAt, () => void onChanged());
  const [android, setAndroid] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [submittingPaid, setSubmittingPaid] = useState(false);
  const [draftPayerName, setDraftPayerName] = useState("");
  const [draftUtr, setDraftUtr] = useState("");
  const paidBtnRef = useRef<HTMLButtonElement>(null);
  const amount = formatExactInr(c.amountInr);
  const holdExpired = left === 0 && !submittingPaid;
  const isUrgent = left !== null && left > 0 && left <= 60;

  useEffect(() => setAndroid(isAndroidUserAgent(navigator.userAgent)), []);

  if (holdExpired) {
    return <EndedScreen checkout={{ ...c, state: "EXPIRED" }} />;
  }

  const androidWizard = android && Boolean(c.payee);
  const intentModeAttr = androidWizard ? "android-manual-wizard" : "yano";

  const holdBanner =
    left !== null ? (
      <div className="text-center">
        <div
          role="timer"
          aria-live={isUrgent ? "assertive" : "polite"}
          data-testid="pay-hold-banner"
          data-urgent={isUrgent ? "true" : "false"}
          className={`mx-auto inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-colors ${
            isUrgent
              ? "border-red-400 bg-red-100 text-red-900"
              : "border-red-200 bg-red-50 text-red-700"
          }`}
        >
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            aria-hidden="true"
            className="shrink-0"
          >
            <circle cx="12" cy="12" r="10" />
            <polyline points="12 6 12 12 16 14" />
          </svg>
          <span>{isUrgent ? "Hurry, expires in" : "Held for you"}</span>
          <span className="font-mono text-sm font-extrabold tabular-nums" data-testid="pay-hold-timer">
            {formatClock(left)}
          </span>
        </div>
        {isUrgent ? (
          <p className="mt-1.5 text-xs font-semibold text-red-700" data-testid="pay-hold-urgent">
            Less than 1 minute left — complete payment and submit your reference now.
          </p>
        ) : null}
      </div>
    ) : null;

  return (
    <ScreenCard testId="checkout-pay">
      <div data-testid="pay-variant" data-variant={intentModeAttr} hidden />
      <Summary checkout={c} />

      {!c.payee ? (
        <>
          <div className="text-center">
            <p className="text-sm font-semibold text-[#5e6473]">Pay exactly</p>
            <p className="text-5xl font-black tracking-tight text-[#111319]" data-testid="pay-amount">
              {amount}
            </p>
            {holdBanner ? <div className="mt-3">{holdBanner}</div> : null}
          </div>
          <p className="rounded-2xl bg-red-50 p-4 text-sm font-semibold text-red-800" role="alert" data-testid="pay-unavailable">
            Payment details are not available right now. Don&apos;t pay yet. Contact the organiser with reference {c.referenceCode}.
          </p>
        </>
      ) : androidWizard ? (
        <>
          {holdBanner}
          <AndroidManualUpiWizard
            scope={c.kind}
            title={c.title}
            subtitle={c.subtitle}
            referenceCode={c.referenceCode}
            amountInr={c.amountInr}
            amountCopyText={upiAmountText(c.amountInr)}
            payeeName={c.payee.payeeName}
            upiId={c.payee.upiId}
            qrPayload={c.payee.qrPayload}
            step5Form={
              <PaidForm
                checkout={c}
                payerName={draftPayerName}
                onPayerNameChange={setDraftPayerName}
                utr={draftUtr}
                onUtrChange={setDraftUtr}
                onDone={onChanged}
                onBusyChange={setSubmittingPaid}
              />
            }
          />
        </>
      ) : (
        <>
          <div className="text-center">
            <p className="text-sm font-semibold text-[#5e6473]">Pay exactly</p>
            <p className="text-5xl font-black tracking-tight text-[#111319]" data-testid="pay-amount">
              {amount}
            </p>
            <p className="mt-2 text-sm text-[#5e6473]">
              to <span className="font-bold text-[#111319]" data-testid="pay-payee">{c.payee.payeeName}</span>
            </p>
            {holdBanner ? <div className="mt-3">{holdBanner}</div> : null}
          </div>

          <p className="text-sm text-[#111319]" data-testid="pay-steps">
            Open any UPI app → <strong>Pay to UPI ID</strong> → paste the UPI ID → enter <strong>{amount}</strong> → pay.
          </p>

          <div className="space-y-2">
            <CopyRow label="UPI ID" value={c.payee.upiId} testId="pay-upi-id" />
            <CopyRow label="Amount" value={upiAmountText(c.amountInr)} display={amount} testId="pay-amount-row" />
          </div>

          {/* QR: for paying from a second phone. Large only on a wide screen with a mouse
              (pay-desktop); phones and tablets in any orientation fold it away. */}
          <div className="hidden justify-center pay-desktop:flex">
            <QrImage payload={c.payee.qrPayload} size={256} alt={`QR to pay ${amount}`} testId="pay-qr" />
          </div>
          <details className="pay-desktop:hidden">
            <summary className="flex min-h-11 cursor-pointer items-center text-sm font-bold text-[#5b3df5]" data-testid="pay-qr-toggle">
              Paying from another phone? Show QR
            </summary>
            <div className="mt-2 flex justify-center">
              <QrImage payload={c.payee.qrPayload} size={200} alt={`QR to pay ${amount}`} testId="pay-qr-mobile" />
            </div>
          </details>

          {formOpen ? (
            <PaidForm
              checkout={c}
              payerName={draftPayerName}
              onPayerNameChange={setDraftPayerName}
              utr={draftUtr}
              onUtrChange={setDraftUtr}
              onDone={onChanged}
              onBusyChange={setSubmittingPaid}
            />
          ) : (
            <PrimaryButton ref={paidBtnRef} disabled={holdExpired} onClick={() => setFormOpen(true)} data-testid="pay-ive-paid">
              I&apos;ve paid
            </PrimaryButton>
          )}
        </>
      )}
    </ScreenCard>
  );
}

function PaidForm({
  checkout: c,
  payerName,
  onPayerNameChange,
  utr,
  onUtrChange,
  onDone,
  onBusyChange
}: {
  checkout: CheckoutView;
  payerName: string;
  onPayerNameChange: (v: string) => void;
  utr: string;
  onUtrChange: (v: string) => void;
  onDone: () => Promise<void>;
  onBusyChange?: (busy: boolean) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submittingRef = useRef(false);
  const utrCheck = checkOptionalUtr(utr);
  const nameRef = useRef<HTMLInputElement>(null);
  useEffect(() => nameRef.current?.focus(), []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy || submittingRef.current) return;
    if (c.holdExpiresAt && Date.parse(c.holdExpiresAt) <= Date.now()) {
      setError("Your reservation hold expired. Please restart checkout.");
      await onDone();
      return;
    }
    if (payerName.trim().length < 2) return setError("Enter the name on your UPI account.");
    if (utrCheck.error) return setError(utrCheck.error);
    submittingRef.current = true;
    setBusy(true);
    onBusyChange?.(true);
    setError(null);
    try {
      const res = await fetch(`/api/checkout/${c.kind}/${encodeURIComponent(c.id)}/paid`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ payerName: payerName.trim(), utr: utrCheck.utr })
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.error ?? "Could not send. Try again.");
      await onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send. Try again.");
      submittingRef.current = false;
      setBusy(false);
      onBusyChange?.(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-3" data-testid="paid-form" noValidate>
      <label className="block text-sm font-bold text-[#111319]">
        Name on your UPI account
        <input
          ref={nameRef}
          value={payerName}
          onChange={(e) => onPayerNameChange(e.target.value)}
          autoComplete="name"
          maxLength={80}
          required
          className="mt-1 min-h-12 w-full rounded-xl border border-[#d6d9e4] px-3 text-base"
          data-testid="paid-payer-name"
        />
        <span className="mt-1 block text-xs font-normal text-[#5e6473]">The organiser looks for this name in their bank.</span>
      </label>
      <label className="block text-sm font-bold text-[#111319]">
        UPI transaction ID (optional)
        <input
          value={utr}
          onChange={(e) => onUtrChange(e.target.value)}
          inputMode="numeric"
          autoComplete="off"
          maxLength={64}
          placeholder="12 digits"
          className="mt-1 min-h-12 w-full rounded-xl border border-[#d6d9e4] px-3 font-mono text-base"
          data-testid="paid-utr"
        />
        <span className="mt-1 block text-xs font-normal text-[#5e6473]" data-testid="paid-utr-hint">
          {utrCheck.hint ?? "Find it in your UPI app's payment details. It helps the organiser find your payment faster."}
        </span>
      </label>
      {error ? (
        <p className="text-sm font-semibold text-red-700" role="alert" data-testid="paid-error">
          {error}
        </p>
      ) : null}
      <PrimaryButton type="submit" disabled={busy} data-testid="paid-submit">
        {busy ? "Sending…" : "Send to organiser"}
      </PrimaryButton>
    </form>
  );
}

function WaitingScreen({
  checkout: c,
  pollStopped,
  onCheckAgain
}: {
  checkout: CheckoutView;
  pollStopped: boolean;
  onCheckAgain: () => void;
}) {
  return (
    <ScreenCard testId="checkout-waiting">
      <div className="flex justify-center">
        <span className="h-10 w-10 animate-spin rounded-full border-4 border-[#e4e6f0] border-t-[#5b3df5]" aria-hidden />
      </div>
      <h1 className="text-center text-xl font-extrabold text-[#111319]">Payment submitted — awaiting organiser verification</h1>
      <p className="text-center text-4xl font-black text-[#111319]">{formatExactInr(c.amountInr)}</p>
      <p className="text-center text-sm text-[#5e6473]">
        Reference <span className="font-mono font-bold text-[#111319]" data-testid="waiting-ref">{c.referenceCode}</span>
      </p>
      <p className="rounded-2xl bg-[#f6f7fb] p-3 text-center text-sm text-[#111319]" data-testid="waiting-hold">
        Your {c.kind === "ticket" ? "tickets are" : "pass is"} held for you while the organiser checks their bank.
      </p>
      {pollStopped ? (
        <SecondaryButton onClick={onCheckAgain} data-testid="waiting-check-again" className="w-full">
          Check again
        </SecondaryButton>
      ) : (
        <p className="text-center text-xs text-[#5e6473]">This page updates by itself. You can leave and come back later.</p>
      )}
      <Link prefetch={false}
        href="/bookings"
        className="flex min-h-11 w-full items-center justify-center rounded-2xl border border-[#d6d9e4] text-sm font-bold text-[#5b3df5]"
        data-testid="waiting-bookings-link"
      >
        My bookings
      </Link>
    </ScreenCard>
  );
}

// ConfirmedScreen replaced by DigitalTicket in @/components/ui/DigitalTicket

function EndedScreen({ checkout: c }: { checkout: CheckoutView }) {
  const noun = c.kind === "ticket" ? "tickets" : "spot";
  const copy =
    c.state === "REJECTED"
      ? {
          title: "The organiser couldn't find your payment",
          body: `${c.rejectionReason ? `Reason: ${c.rejectionReason}. ` : ""}Your ${noun} went back on sale. If money left your account, contact the organiser with reference ${c.referenceCode}.`
        }
      : c.state === "EXPIRED"
        ? {
            title: "Your hold ran out",
            body: `You didn't submit payment within ${CHECKOUT_HOLD_MINUTES} minutes, so the ${noun} went back on sale. If money was debited from your UPI app, contact the organiser with reference ${c.referenceCode}.`
          }
        : { title: "This booking was cancelled", body: `Reference ${c.referenceCode}.` };
  return (
    <ScreenCard testId={`checkout-${c.state.toLowerCase()}`}>
      <h1 className="text-xl font-extrabold text-[#111319]" data-testid="ended-title">{copy.title}</h1>
      <p className="text-sm text-[#5e6473]" data-testid="ended-body">{copy.body}</p>
      <Link prefetch={false} href={c.retryHref} data-primary="true" className="flex min-h-14 w-full items-center justify-center rounded-2xl bg-[#5b3df5] text-base font-extrabold text-white" data-testid="retry-btn">
        {c.state === "EXPIRED" ? "Restart checkout" : "Try again"}
      </Link>
      <SecondaryButton className="w-full" onClick={() => window.location.assign("/bookings")}>
        My bookings
      </SecondaryButton>
    </ScreenCard>
  );
}
