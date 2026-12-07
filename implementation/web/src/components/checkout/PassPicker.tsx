"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { CHECKOUT_HOLD_MINUTES, formatExactInr, type MembershipPlan } from "@nightlifez/shared";
import { InlinePhoneOtpGate, type VerifiedPhoneUser } from "@/components/InlinePhoneOtpGate";
import { PrimaryButton, ScreenCard } from "./ui";

/**
 * Step 2 for an Exclusive Access pass: one pass per person, so no quantity. Spots left
 * come from the server (polled while visible). "Continue" creates the pass request,
 * which holds a spot for 30 minutes, and opens the pay screen.
 */
export function PassPicker({ plan, payReady }: { plan: Omit<MembershipPlan, "privateInviteUrl" | "accessLinks">; payReady: boolean }) {
  const router = useRouter();
  const [spotsLeft, setSpotsLeft] = useState<number | null>(null);
  const [user, setUser] = useState<VerifiedPhoneUser | null>(null);
  const [needOtp, setNeedOtp] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchSpots = useCallback(async () => {
    try {
      const res = await fetch(`/api/checkout/quote?planId=${encodeURIComponent(plan.id)}`, { cache: "no-store" });
      if (res.ok) setSpotsLeft((await res.json()).spotsLeft ?? null);
    } catch {
      // keep last value
    }
  }, [plan.id]);

  useEffect(() => {
    void fetchSpots();
    let t: number | null = null;
    const start = () => {
      if (t === null) t = window.setInterval(() => void fetchSpots(), 15000);
    };
    const stop = () => {
      if (t !== null) window.clearInterval(t);
      t = null;
    };
    const onVis = () => (document.visibilityState === "visible" ? (void fetchSpots(), start()) : stop());
    if (document.visibilityState === "visible") start();
    document.addEventListener("visibilitychange", onVis);
    fetch("/api/auth/me", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d?.user?.phone && setUser(d.user as VerifiedPhoneUser))
      .catch(() => {});
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [fetchSpots]);

  async function join(verified: VerifiedPhoneUser | null) {
    if (!verified?.phone) {
      setNeedOtp(true);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/exclusive-access", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ planId: plan.id })
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.error ?? "Could not hold your spot. Try again.");
      router.push(`/checkout/pass/${encodeURIComponent(json.membership.id)}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not hold your spot. Try again.");
      setBusy(false);
      void fetchSpots();
    }
  }

  const full = spotsLeft !== null && spotsLeft <= 0;
  return (
    <ScreenCard testId="pass-picker">
      <div>
        <p className="text-xs font-bold uppercase tracking-wide text-[#5b3df5]">{plan.category ?? "Exclusive Access"}</p>
        <h1 className="text-xl font-extrabold text-[#111319]">{plan.name}</h1>
        {plan.organizationName ? <p className="text-xs text-[#5e6473]">{plan.organizationName}</p> : null}
      </div>
      <p className="text-sm text-[#5e6473]">{plan.description}</p>
      {plan.perks.length > 0 ? (
        <ul className="space-y-1 text-sm text-[#111319]">
          {plan.perks.map((p) => (
            <li key={p}>• {p}</li>
          ))}
        </ul>
      ) : null}
      <p className="text-sm text-[#5e6473]" data-testid="pass-spots">
        {spotsLeft === null ? `${plan.durationDays}-day pass` : full ? "Full right now" : `${spotsLeft} spot${spotsLeft === 1 ? "" : "s"} left · ${plan.durationDays}-day pass`}
      </p>
      <div className="flex items-baseline justify-between border-t border-[#e4e6f0] pt-4">
        <span className="text-sm text-[#5e6473]">Total</span>
        <span className="text-2xl font-black text-[#111319]" data-testid="pass-total">
          {formatExactInr(plan.priceInr)}
        </span>
      </div>
      {!payReady ? (
        <p className="rounded-2xl bg-amber-50 p-3 text-sm font-semibold text-amber-900" data-testid="pass-unavailable">
          Online payment for this pass isn&apos;t set up yet. Check back soon.
        </p>
      ) : null}
      {needOtp && !user ? (
        <InlinePhoneOtpGate
          title="Verify your mobile number"
          subtitle="Your pass is linked to this number."
          actionLabel="Verify & continue"
          verifiedUser={null}
          onVerified={(u) => {
            setUser(u);
            setNeedOtp(false);
            void join(u);
          }}
          compact
          testIdPrefix="exclusive-otp"
        />
      ) : (
        <PrimaryButton onClick={() => void join(user)} disabled={busy || full || !payReady} data-testid="pass-continue">
          {busy ? "Holding your spot…" : "Continue"}
        </PrimaryButton>
      )}
      {error ? (
        <p className="text-sm font-semibold text-red-700" role="alert" data-testid="pass-error">
          {error}
        </p>
      ) : null}
      <p className="text-center text-xs text-[#5e6473]">
        Your spot is held for {CHECKOUT_HOLD_MINUTES} minutes while you pay.
      </p>
    </ScreenCard>
  );
}
