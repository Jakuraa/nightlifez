"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { CHECKOUT_HOLD_MINUTES, formatExactInr, formatInr, type BookingQuestion, type PulseEvent } from "@nightlifez/shared";
import { InlinePhoneOtpGate, type VerifiedPhoneUser } from "@/components/InlinePhoneOtpGate";
import { PrimaryButton, ScreenCard } from "./ui";

/**
 * Step 2: pick a ticket type and quantity. Remaining stock and the total come from the
 * server (polled while the tab is visible). "Continue" creates the booking, which holds
 * the tickets for 30 minutes, and opens the pay screen.
 */

type Answer = string | number | boolean | string[];
type Quote = {
  tierId: string;
  quantity: number;
  offerCode: string | null;
  offerRejectionReason: string | null;
  subtotalInr: number;
  discountInr: number;
  feeInr: number;
  totalInr: number;
};
type TierLive = { id: string; remaining: number; maxPerOrder: number };

const STOCK_POLL_MS = 15000;

function readAttribution(): Record<string, string | undefined> {
  const sp = new URLSearchParams(window.location.search);
  const cookieRef = document.cookie.match(/(?:^|;\s*)nlz_ref_code=([^;]+)/)?.[1];
  return {
    referralCode: sp.get("ref") || (cookieRef ? decodeURIComponent(cookieRef) : undefined),
    campaignId: sp.get("campaignId") || undefined,
    placementId: sp.get("placementId") || undefined,
    utmSource: sp.get("utm_source") || undefined,
    utmMedium: sp.get("utm_medium") || undefined,
    utmCampaign: sp.get("utm_campaign") || undefined
  };
}

export function TicketPicker({ event, payReady }: { event: PulseEvent; payReady: boolean }) {
  const router = useRouter();
  const firstOpen = event.tiers.find((t) => t.remainingQuota > 0);
  const [tierId, setTierId] = useState<string | null>(firstOpen?.id ?? null);
  const [qty, setQty] = useState(1);
  const [sessionId, setSessionId] = useState<string | null>(event.sessions?.[0]?.id ?? null);
  const [live, setLive] = useState<Record<string, TierLive>>(() =>
    Object.fromEntries(event.tiers.map((t) => [t.id, { id: t.id, remaining: t.remainingQuota, maxPerOrder: t.maxPerOrder }]))
  );
  const [quote, setQuote] = useState<Quote | null>(null);
  const [promoInput, setPromoInput] = useState("");
  const [promo, setPromo] = useState<string | null>(null);
  const [questions, setQuestions] = useState<BookingQuestion[]>([]);
  const [answers, setAnswers] = useState<Record<number, Record<string, Answer>>>({});
  const [user, setUser] = useState<VerifiedPhoneUser | null>(null);
  const [needOtp, setNeedOtp] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [requested, setRequested] = useState<string | null>(null);

  const tier = event.tiers.find((t) => t.id === tierId) ?? null;
  const remaining = tier ? live[tier.id]?.remaining ?? 0 : 0;
  const maxQty = tier ? Math.max(0, Math.min(10, live[tier.id]?.maxPerOrder ?? tier.maxPerOrder, remaining)) : 0;

  const fetchQuote = useCallback(async () => {
    const q = new URLSearchParams({ eventSlug: event.slug });
    if (tierId && qty > 0) {
      q.set("tierId", tierId);
      q.set("quantity", String(qty));
      if (promo) q.set("offerCode", promo);
    }
    try {
      const res = await fetch(`/api/checkout/quote?${q}`, { cache: "no-store" });
      if (!res.ok) return;
      const json = await res.json();
      setLive(Object.fromEntries((json.tiers as TierLive[]).map((t) => [t.id, t])));
      setQuote(json.quote ?? null);
    } catch {
      // keep the last known numbers
    }
  }, [event.slug, tierId, qty, promo]);

  useEffect(() => {
    void fetchQuote();
  }, [fetchQuote]);

  // Live stock while the page is visible.
  useEffect(() => {
    let t: number | null = null;
    const start = () => {
      if (t === null) t = window.setInterval(() => void fetchQuote(), STOCK_POLL_MS);
    };
    const stop = () => {
      if (t !== null) window.clearInterval(t);
      t = null;
    };
    const onVis = () => (document.visibilityState === "visible" ? (void fetchQuote(), start()) : stop());
    if (document.visibilityState === "visible") start();
    document.addEventListener("visibilitychange", onVis);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [fetchQuote]);

  // Keep the quantity inside what is left.
  useEffect(() => {
    if (maxQty > 0 && qty > maxQty) setQty(maxQty);
  }, [maxQty, qty]);

  useEffect(() => {
    fetch(`/api/events/${encodeURIComponent(event.slug)}/questions`)
      .then((r) => r.json())
      .then((d) => Array.isArray(d?.questions) && setQuestions(d.questions))
      .catch(() => {});
    fetch("/api/auth/me", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d?.user?.phone && setUser(d.user as VerifiedPhoneUser))
      .catch(() => {});
  }, [event.slug]);

  async function book(verified: VerifiedPhoneUser | null) {
    if (!tier || qty < 1) return;
    if (!verified?.phone) {
      setNeedOtp(true);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const attendees =
        questions.length > 0
          ? Array.from({ length: qty }, (_, i) => ({
              tierId: tier.id,
              fullName: verified.fullName && verified.fullName !== "NIGHTLIFEZ Member" ? verified.fullName : "Verified Guest",
              email: verified.email ?? "",
              phone: verified.phone,
              answers: answers[i] ?? {}
            }))
          : undefined;
      const res = await fetch("/api/bookings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          eventSlug: event.slug,
          sessionId,
          paymentChannel: "ORGANISER_UPI",
          items: [{ tierId: tier.id, quantity: qty }],
          offerCode: quote?.offerCode ?? undefined,
          attendees,
          ...readAttribution()
        })
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.error ?? "Could not hold your tickets. Try again.");
      if (json.booking?.status === "PENDING_APPROVAL") {
        setRequested(json.booking.referenceCode);
        setBusy(false);
        return;
      }
      router.push(`/checkout/ticket/${encodeURIComponent(json.booking.id)}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not hold your tickets. Try again.");
      setBusy(false);
      void fetchQuote();
    }
  }

  if (requested) {
    return (
      <ScreenCard testId="picker-requested">
        <h1 className="text-xl font-extrabold text-[#111319]">Request sent</h1>
        <p className="text-sm text-[#5e6473]">
          The organiser reviews requests for this event. You pay only after they approve. Reference{" "}
          <span className="font-mono font-bold text-[#111319]">{requested}</span>.
        </p>
        <Link href="/bookings" data-primary="true" className="flex min-h-14 items-center justify-center rounded-2xl bg-[#5b3df5] text-base font-extrabold text-white">
          Go to My bookings
        </Link>
      </ScreenCard>
    );
  }

  const canPay = payReady || Boolean(event.approvalRequired);
  return (
    <ScreenCard testId="ticket-picker">
      <div>
        <h1 className="text-xl font-extrabold text-[#111319]">{event.title}</h1>
        <p className="text-xs text-[#5e6473]">
          {event.dateLabel} · {event.venueName}
        </p>
      </div>

      {event.sessions && event.sessions.length > 1 ? (
        <label className="block text-sm font-bold text-[#111319]">
          Show
          <select
            value={sessionId ?? ""}
            onChange={(e) => setSessionId(e.target.value)}
            className="mt-1 min-h-12 w-full rounded-xl border border-[#d6d9e4] bg-white px-3 text-base"
            data-testid="picker-session"
          >
            {event.sessions.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
      ) : null}

      <fieldset className="space-y-2">
        <legend className="mb-2 text-sm font-bold text-[#111319]">Ticket type</legend>
        {event.tiers.map((t) => {
          const left = live[t.id]?.remaining ?? t.remainingQuota;
          const soldOut = left <= 0;
          return (
            <label
              key={t.id}
              className={`flex min-h-14 cursor-pointer items-center justify-between gap-3 rounded-2xl border px-4 py-3 ${
                tierId === t.id ? "border-[#5b3df5] bg-[#f4f1ff]" : "border-[#e4e6f0]"
              } ${soldOut ? "cursor-not-allowed opacity-50" : ""}`}
              data-testid={`picker-tier-${t.id}`}
            >
              <span className="flex min-w-0 items-center gap-3">
                <input
                  type="radio"
                  name="tier"
                  value={t.id}
                  checked={tierId === t.id}
                  disabled={soldOut}
                  onChange={() => setTierId(t.id)}
                  className="h-5 w-5 shrink-0 accent-[#5b3df5]"
                />
                <span className="min-w-0">
                  <span className="block text-base font-bold text-[#111319]">{t.name}</span>
                  <span className="block text-xs text-[#5e6473]" data-testid={`picker-left-${t.id}`}>
                    {soldOut ? "Sold out" : `${left} left`}
                  </span>
                </span>
              </span>
              <span className="shrink-0 text-base font-extrabold text-[#111319]">{formatInr(t.priceInr)}</span>
            </label>
          );
        })}
      </fieldset>

      <div className="flex items-center justify-between">
        <span className="text-sm font-bold text-[#111319]">How many?</span>
        <div className="flex items-center gap-3">
          <button
            type="button"
            aria-label="One fewer ticket"
            onClick={() => setQty((q) => Math.max(1, q - 1))}
            disabled={qty <= 1}
            className="h-11 w-11 rounded-xl border border-[#d6d9e4] text-xl font-bold disabled:opacity-40"
            data-testid="picker-qty-minus"
          >
            −
          </button>
          <span className="w-8 text-center text-xl font-extrabold" data-testid="picker-qty">
            {qty}
          </span>
          <button
            type="button"
            aria-label="One more ticket"
            onClick={() => setQty((q) => Math.min(maxQty, q + 1))}
            disabled={qty >= maxQty}
            className="h-11 w-11 rounded-xl border border-[#d6d9e4] text-xl font-bold disabled:opacity-40"
            data-testid="picker-qty-plus"
          >
            +
          </button>
        </div>
      </div>

      {questions.length > 0 ? (
        <div className="space-y-3">
          {Array.from({ length: qty }, (_, idx) => (
            <div key={idx} className="space-y-2 rounded-2xl bg-[#f6f7fb] p-3">
              <p className="text-sm font-bold text-[#111319]">Ticket {idx + 1}</p>
              {questions.map((q) => (
                <QuestionInput
                  key={q.id}
                  q={q}
                  value={answers[idx]?.[q.id]}
                  onChange={(v) => setAnswers((p) => ({ ...p, [idx]: { ...(p[idx] ?? {}), [q.id]: v } }))}
                />
              ))}
            </div>
          ))}
        </div>
      ) : null}

      <details className="rounded-2xl border border-[#e4e6f0] px-3" open={Boolean(promo)}>
        <summary className="flex min-h-11 cursor-pointer items-center text-sm font-bold text-[#5b3df5]" data-testid="picker-promo-toggle">
          Have a promo code?
        </summary>
        <div className="flex gap-2 pb-3">
          <input
            value={promoInput}
            onChange={(e) => setPromoInput(e.target.value)}
            aria-label="Promo code"
            placeholder="Promo code"
            autoCapitalize="characters"
            className="min-h-11 min-w-0 flex-1 rounded-xl border border-[#d6d9e4] px-3 text-base uppercase"
            data-testid="picker-promo-input"
          />
          <button
            type="button"
            onClick={() => setPromo(promoInput.trim().toUpperCase() || null)}
            className="min-h-11 min-w-16 rounded-xl border border-[#111319] px-4 text-sm font-bold text-[#111319]"
            data-testid="picker-promo-apply"
          >
            Apply
          </button>
        </div>
        {quote?.offerRejectionReason ? (
          <p className="pb-3 text-xs font-semibold text-red-700" data-testid="picker-promo-error">
            {quote.offerRejectionReason}
          </p>
        ) : quote?.offerCode ? (
          <p className="pb-3 text-xs font-semibold text-emerald-700" data-testid="picker-promo-applied">
            {quote.offerCode} applied: −{formatExactInr(quote.discountInr)}
          </p>
        ) : null}
      </details>

      <div className="flex items-baseline justify-between border-t border-[#e4e6f0] pt-4">
        <span className="text-sm text-[#5e6473]">
          Total{quote && quote.feeInr > 0 ? ` (incl. ${formatExactInr(quote.feeInr)} fee)` : ""}
        </span>
        <span className="text-2xl font-black text-[#111319]" data-testid="picker-total">
          {quote && quote.tierId === tierId && quote.quantity === qty ? formatExactInr(quote.totalInr) : "…"}
        </span>
      </div>

      {!canPay ? (
        <p className="rounded-2xl bg-amber-50 p-3 text-sm font-semibold text-amber-900" data-testid="picker-unavailable">
          Online payment for this event isn&apos;t set up yet. Check back soon.
        </p>
      ) : null}

      {needOtp && !user ? (
        <InlinePhoneOtpGate
          title="Verify your mobile number"
          subtitle="We send your tickets to this number."
          actionLabel="Verify & continue"
          verifiedUser={null}
          onVerified={(u) => {
            setUser(u);
            setNeedOtp(false);
            void book(u);
          }}
          compact
          testIdPrefix="checkout-otp"
        />
      ) : (
        <PrimaryButton
          onClick={() => void book(user)}
          disabled={busy || !tier || maxQty < 1 || !canPay}
          data-testid="picker-continue"
        >
          {busy ? "Holding your tickets…" : event.approvalRequired ? "Request tickets" : "Continue"}
        </PrimaryButton>
      )}
      {error ? (
        <p className="text-sm font-semibold text-red-700" role="alert" data-testid="picker-error">
          {error}
        </p>
      ) : null}
      <p className="text-center text-xs text-[#5e6473]">
        Tickets are held for {CHECKOUT_HOLD_MINUTES} minutes while you pay.
      </p>
    </ScreenCard>
  );
}

function QuestionInput({ q, value, onChange }: { q: BookingQuestion; value: Answer | undefined; onChange: (v: Answer) => void }) {
  const label = (
    <span className="block text-sm font-semibold text-[#111319]">
      {q.label}
      {q.required ? <span className="text-red-600"> *</span> : null}
    </span>
  );
  const cls = "mt-1 min-h-11 w-full rounded-xl border border-[#d6d9e4] bg-white px-3 text-base";
  if (q.fieldType === "DROPDOWN") {
    return (
      <label className="block">
        {label}
        <select value={String(value ?? "")} onChange={(e) => onChange(e.target.value)} className={cls}>
          <option value="">Choose…</option>
          {q.options.map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </select>
      </label>
    );
  }
  if (q.fieldType === "MULTI_CHOICE") {
    const arr = Array.isArray(value) ? value : [];
    return (
      <fieldset>
        {label}
        <div className="mt-1 flex flex-wrap gap-2">
          {q.options.map((o) => (
            <label key={o} className="flex min-h-11 items-center gap-2 rounded-xl bg-white px-3 text-sm">
              <input type="checkbox" checked={arr.includes(o)} onChange={() => onChange(arr.includes(o) ? arr.filter((x) => x !== o) : [...arr, o])} />
              {o}
            </label>
          ))}
        </div>
      </fieldset>
    );
  }
  if (q.fieldType === "SHORT_TEXT" || q.fieldType === "NUMBER" || q.fieldType === "LONG_TEXT") {
    return (
      <label className="block">
        {label}
        <input
          type={q.fieldType === "NUMBER" ? "number" : "text"}
          value={String(value ?? "")}
          onChange={(e) => onChange(e.target.value)}
          className={cls}
        />
      </label>
    );
  }
  return (
    <label className="flex min-h-11 items-center gap-2 text-sm">
      <input type="checkbox" checked={Boolean(value)} onChange={(e) => onChange(e.target.checked)} />
      {q.label}
    </label>
  );
}
