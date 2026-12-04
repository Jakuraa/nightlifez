"use client";

import QRCode from "qrcode";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  formatInr,
  SEED_CITIES,
  type MembershipPlan,
  type MembershipRecord
} from "@nightlifez/shared";
import { AppHeader } from "@/components/AppHeader";
import { InlinePhoneOtpGate, type VerifiedPhoneUser } from "@/components/InlinePhoneOtpGate";

function DownloadableAccessPass({ m }: { m: MembershipRecord }) {
  const [qrUrl, setQrUrl] = useState<string | null>(null);
  useEffect(() => {
    QRCode.toDataURL(m.passCode || m.referenceCode, { width: 180, margin: 1 })
      .then((u) => setQrUrl(u))
      .catch(() => setQrUrl(null));
  }, [m.passCode, m.referenceCode]);

  function downloadPass() {
    if (!qrUrl) return;
    const a = document.createElement("a");
    a.href = qrUrl;
    a.download = `nightlifez-access-${m.passCode || m.referenceCode}.png`;
    a.click();
  }

  return (
    <div className="flex flex-col items-center rounded-2xl border border-[#e4e6f0] bg-white p-3">
      {qrUrl ? (
        <img src={qrUrl} alt={`Access Pass ${m.passCode}`} className="h-24 w-24 rounded-lg" />
      ) : (
        <div className="flex h-24 w-24 items-center justify-center bg-slate-100 text-[10px] text-slate-500">
          QR...
        </div>
      )}
      <span className="mt-1.5 font-mono text-[10px] font-bold text-slate-700">{m.passCode}</span>
      {qrUrl ? (
        <button
          type="button"
          onClick={downloadPass}
          className="mt-1 rounded-lg bg-[#efeafe] px-2.5 py-1 text-[10px] font-bold text-[#5b3df5]"
        >
          Download Pass
        </button>
      ) : null}
    </div>
  );
}

export default function ExclusiveAccessPage() {
  const [plans, setPlans] = useState<MembershipPlan[]>([]);
  const [myMemberships, setMyMemberships] = useState<MembershipRecord[]>([]);
  const [demoMode, setDemoMode] = useState(false);
  const [productionMode, setProductionMode] = useState(false);
  const [selectedCategory, setSelectedCategory] = useState<string>("all");
  const [selectedColour, setSelectedColour] = useState<string>("all");
  const [verifiedUser, setVerifiedUser] = useState<VerifiedPhoneUser | null>(null);
  const [pendingPlanId, setPendingPlanId] = useState<string | null>(null);
  const [checkoutPlan, setCheckoutPlan] = useState<MembershipPlan | null>(null);
  const [createdOrder, setCreatedOrder] = useState<{
    membership: MembershipRecord;
    upiUri: string | null;
    payeeName?: string | null;
    upiId?: string | null;
  } | null>(null);
  const [upiQrUrl, setUpiQrUrl] = useState<string | null>(null);
  const [isAndroidMobile, setIsAndroidMobile] = useState(false);
  const [isIosMobile, setIsIosMobile] = useState(false);
  const [upiIntentPending, setUpiIntentPending] = useState(false);
  const [copiedField, setCopiedField] = useState<"upi" | "ref" | null>(null);
  const [upiTxRef, setUpiTxRef] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/exclusive-access", { cache: "no-store" });
      if (res.ok) {
        const data = await res.json();
        setPlans(data.plans ?? []);
        setMyMemberships(data.myMemberships ?? []);
        setDemoMode(Boolean(data.demoMode));
        setProductionMode(Boolean(data.productionMode));
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (typeof window !== "undefined") {
      const ua = window.navigator.userAgent || "";
      setIsAndroidMobile(/Android/i.test(ua));
      setIsIosMobile(/iPhone|iPad|iPod/i.test(ua));
    }
    void loadData();
    fetch("/api/auth/me", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.user?.phone) {
          setVerifiedUser({
            id: data.user.id,
            phone: data.user.phone,
            fullName: data.user.fullName,
            email: data.user.email,
            role: data.user.role
          });
        }
      })
      .catch(() => {});
  }, [loadData]);

  useEffect(() => {
    if (!createdOrder?.upiUri) {
      setUpiQrUrl(null);
      return;
    }
    QRCode.toDataURL(createdOrder.upiUri, { width: 200, margin: 1 })
      .then((u) => setUpiQrUrl(u))
      .catch(() => setUpiQrUrl(null));
  }, [createdOrder?.upiUri]);

  const categories = useMemo(() => {
    return Array.from(new Set(plans.map((p) => p.category || "Nightlife & Social")));
  }, [plans]);

  const colourTags = useMemo(() => {
    return Array.from(new Set(plans.map((p) => p.colourTag || "#5B3DF5")));
  }, [plans]);

  const visiblePlans = useMemo(() => {
    return plans.filter((p) => {
      if (selectedCategory !== "all" && p.category !== selectedCategory) return false;
      if (selectedColour !== "all" && p.colourTag?.toLowerCase() !== selectedColour.toLowerCase()) return false;
      return true;
    });
  }, [plans, selectedCategory, selectedColour]);

  const initiateCheckout = useCallback(
    async (planId: string, simulateDemo = false) => {
      setBusy(true);
      setError(null);
      setNotice(null);
      try {
        const res = await fetch("/api/exclusive-access", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            planId,
            simulateDemoSuccess: simulateDemo
          })
        });
        const data = await res.json();
        if (!res.ok) {
          if (res.status === 401 || data.code === "PHONE_VERIFICATION_REQUIRED") {
            setPendingPlanId(planId);
            return;
          }
          throw new Error(data.error ?? "Unable to join Exclusive Access.");
        }
        setCreatedOrder(data);
        setPendingPlanId(null);
        setNotice(
          data.membership?.status === "ACTIVE"
            ? "Exclusive Access activated! Your protected community links are unlocked below."
            : "Exclusive Access pass reserved! Complete payment verification to unlock group links."
        );
        await loadData();
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not complete checkout.");
      } finally {
        setBusy(false);
      }
    },
    [loadData]
  );

  async function submitUpiClaim(e: React.FormEvent) {
    e.preventDefault();
    if (!createdOrder?.membership?.referenceCode) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/exclusive-access", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          referenceCode: createdOrder.membership.referenceCode,
          upiTxRef
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Could not submit UPI claim.");
      setNotice("UTR submitted. Organiser verification will unlock your private community links.");
      setUpiTxRef("");
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "UTR submission failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen pb-16">
      <AppHeader cities={SEED_CITIES} />

      <main className="mx-auto max-w-6xl space-y-8 px-3 py-6 sm:px-6">
        <section className="rounded-3xl border border-[#e4e6f0] bg-white p-6 shadow-sm sm:p-8">
          <span className="inline-flex rounded-full bg-[#efeafe] px-3 py-1 text-xs font-bold uppercase tracking-wide text-[#5b3df5]">
            Exclusive Access · night communities & private circles
          </span>
          <h1 className="mt-2 text-2xl font-extrabold tracking-tight text-[#111322] sm:text-3xl">
            Curated Communities & Member Circles
          </h1>
          <p className="mt-1.5 max-w-2xl text-sm text-[#5e6473]">
            Browse circles without registering. Verify your mobile number via OTP only when joining an Exclusive Access circle to receive your digital pass and protected group invite links.
          </p>

          <div className="mt-5 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setSelectedCategory("all")}
              className={`rounded-full px-3.5 py-1.5 text-xs font-bold ${
                selectedCategory === "all"
                  ? "bg-[#5b3df5] text-white"
                  : "border border-[#e4e6f0] bg-white text-[#5e6473]"
              }`}
            >
              All Categories
            </button>
            {categories.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setSelectedCategory(cat)}
                className={`rounded-full px-3.5 py-1.5 text-xs font-bold ${
                  selectedCategory === cat
                    ? "bg-[#5b3df5] text-white"
                    : "border border-[#e4e6f0] bg-white text-[#5e6473]"
                }`}
              >
                {cat}
              </button>
            ))}
            {colourTags.length > 1 ? (
              <div className="ml-auto flex items-center gap-1.5 text-xs">
                <span className="text-[#5e6473]">Colour:</span>
                <button
                  type="button"
                  onClick={() => setSelectedColour("all")}
                  className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${
                    selectedColour === "all" ? "bg-[#111322] text-white" : "border border-[#e4e6f0]"
                  }`}
                >
                  Any
                </button>
                {colourTags.map((col) => (
                  <button
                    key={col}
                    type="button"
                    aria-label={`Filter colour ${col}`}
                    onClick={() => setSelectedColour(col)}
                    style={{ backgroundColor: col }}
                    className={`h-5 w-5 rounded-full border-2 ${
                      selectedColour === col ? "border-[#111322] scale-110" : "border-white"
                    }`}
                  />
                ))}
              </div>
            ) : null}
          </div>
        </section>

        {error ? (
          <div className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700">
            {error}
          </div>
        ) : null}
        {notice ? (
          <div className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-900">
            {notice}
          </div>
        ) : null}

        {pendingPlanId && !verifiedUser ? (
          <section className="rounded-3xl border border-[#5b3df5]/30 bg-white p-5 shadow-sm">
            <InlinePhoneOtpGate
              title="Verify your mobile number to join Exclusive Access"
              subtitle="One-step phone verification unlocks your digital pass and private circle links."
              actionLabel="Verify Phone & Join"
              verifiedUser={verifiedUser}
              onVerified={(u) => {
                setVerifiedUser(u);
                const id = pendingPlanId;
                setPendingPlanId(null);
                void initiateCheckout(id, demoMode);
              }}
              testIdPrefix="exclusive-otp"
            />
          </section>
        ) : null}

        {createdOrder ? (
          <section
            className="rounded-3xl border border-amber-200 bg-[#fffbeb] p-6 shadow-sm"
            data-testid="exclusive-access-checkout-result"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-bold text-amber-900">
                  {createdOrder.membership.status}
                </span>
                <h2 className="mt-1 text-lg font-extrabold text-[#111322]">
                  Pass Reference {createdOrder.membership.referenceCode}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setCreatedOrder(null)}
                className="text-xs font-semibold text-slate-600 underline"
              >
                Close
              </button>
            </div>

            {createdOrder.membership.status === "ACTIVE" &&
            createdOrder.membership.accessLinks &&
            createdOrder.membership.accessLinks.length > 0 ? (
              <div className="mt-4 space-y-2 rounded-2xl border border-emerald-200 bg-white p-4">
                <p className="text-xs font-bold uppercase text-emerald-800">
                  Unlocked Private Community Links
                </p>
                <div className="flex flex-wrap gap-2">
                  {createdOrder.membership.accessLinks.map((lnk) => (
                    <a
                      key={lnk.id}
                      href={lnk.inviteUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="rounded-xl bg-[#5b3df5] px-4 py-2 text-xs font-bold text-white"
                    >
                      Join {lnk.label} ({lnk.platform.replace(/_/g, " ")}) →
                    </a>
                  ))}
                </div>
              </div>
            ) : createdOrder.upiUri ? (
              <div className="mt-4 space-y-4">
                <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
                  {!isAndroidMobile && !isIosMobile && upiQrUrl ? (
                    <img
                      src={upiQrUrl}
                      alt="UPI Payment QR"
                      data-testid="exclusive-upi-qr"
                      className="h-32 w-32 rounded-xl border border-slate-200 bg-white p-2"
                    />
                  ) : null}
                  <div className="space-y-2 text-xs text-slate-800">
                    <div className="flex flex-wrap items-center gap-2">
                      <span>
                        <strong>Payee:</strong> {createdOrder.payeeName} (
                        <span className="font-mono font-bold">{createdOrder.upiId}</span>)
                      </span>
                      {createdOrder.upiId ? (
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await navigator.clipboard.writeText(createdOrder.upiId!);
                              setCopiedField("upi");
                              setTimeout(() => setCopiedField(null), 2000);
                            } catch {}
                          }}
                          className="rounded-lg border border-amber-300 bg-white px-2 py-0.5 text-[11px] font-bold text-amber-900"
                        >
                          {copiedField === "upi" ? "Copied UPI ID!" : "Copy UPI ID"}
                        </button>
                      ) : null}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span>
                        <strong>Reference:</strong>{" "}
                        <span className="font-mono font-bold">{createdOrder.membership.referenceCode}</span>
                      </span>
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText(createdOrder.membership.referenceCode);
                            setCopiedField("ref");
                            setTimeout(() => setCopiedField(null), 2000);
                          } catch {}
                        }}
                        className="rounded-lg border border-amber-300 bg-white px-2 py-0.5 text-[11px] font-bold text-amber-900"
                      >
                        {copiedField === "ref" ? "Copied Ref!" : "Copy Payment Reference"}
                      </button>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <a
                        href={createdOrder.upiUri}
                        onClick={() => setUpiIntentPending(true)}
                        data-testid="exclusive-upi-intent"
                        className="inline-block rounded-xl bg-[#5b3df5] px-4 py-2.5 text-xs font-bold text-white"
                      >
                        {isAndroidMobile || isIosMobile
                          ? upiIntentPending
                            ? "Retry Pay with UPI"
                            : "Pay with UPI"
                          : "Open UPI Payment App"}
                      </a>
                      {isIosMobile && createdOrder.upiUri.includes("?") ? (
                        <>
                          <a
                            href={`tez://upi/pay${createdOrder.upiUri.slice(createdOrder.upiUri.indexOf("?"))}`}
                            onClick={() => setUpiIntentPending(true)}
                            className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-[11px] font-bold"
                          >
                            GPay
                          </a>
                          <a
                            href={`phonepe://pay${createdOrder.upiUri.slice(createdOrder.upiUri.indexOf("?"))}`}
                            onClick={() => setUpiIntentPending(true)}
                            className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-[11px] font-bold"
                          >
                            PhonePe
                          </a>
                          <a
                            href={`paytmmp://pay${createdOrder.upiUri.slice(createdOrder.upiUri.indexOf("?"))}`}
                            onClick={() => setUpiIntentPending(true)}
                            className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-[11px] font-bold"
                          >
                            Paytm
                          </a>
                        </>
                      ) : null}
                    </div>
                    {upiIntentPending ? (
                      <p className="rounded-xl border border-indigo-200 bg-white px-3 py-2 text-[11px] font-semibold text-indigo-950">
                        Pending verification — returning from your UPI app does not auto-activate your Exclusive Access pass. Enter your 12-digit UTR below.
                      </p>
                    ) : null}
                  </div>
                </div>
                <form onSubmit={submitUpiClaim} className="flex flex-wrap gap-2">
                  <input
                    type="text"
                    required
                    minLength={6}
                    value={upiTxRef}
                    onChange={(e) => setUpiTxRef(e.target.value)}
                    placeholder="Enter 12-digit UPI UTR reference"
                    className="min-w-[220px] flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-mono"
                  />
                  <button
                    type="submit"
                    disabled={busy}
                    className="rounded-xl bg-[#111322] px-4 py-2 text-xs font-bold text-white"
                  >
                    Submit UPI Ref (Manual Review)
                  </button>
                </form>
                <p className="text-[11px] font-medium text-amber-900">
                  Direct UPI Only — Manual verification required: protected group links unlock only after the organiser verifies credit in their bank/UPI app.
                </p>
              </div>
            ) : createdOrder.membership.status === "PENDING_PAYMENT" ? (
              <div
                className="mt-4 rounded-2xl border border-amber-300 bg-white p-4 text-xs text-amber-900"
                data-testid="exclusive-payment-unavailable"
              >
                Direct UPI checkout is currently unavailable because this organiser has not configured a verified UPI ID.
              </div>
            ) : null}
          </section>
        ) : null}

        {/* Exclusive Access Plans Grid */}
        <section className="space-y-4">
          <h2 className="text-lg font-extrabold text-[#111322]">Available Exclusive Access Circles</h2>
          {loading ? (
            <div className="rounded-2xl border border-[#e4e6f0] bg-white p-8 text-sm text-[#5e6473]">
              Loading Exclusive Access circles...
            </div>
          ) : visiblePlans.length === 0 ? (
            <div className="rounded-2xl border border-[#e4e6f0] bg-white p-8 text-sm text-[#5e6473]">
              No Exclusive Access circles match the selected filter right now.
            </div>
          ) : (
            <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
              {visiblePlans.map((plan) => (
                <article
                  key={plan.id}
                  data-testid={`exclusive-plan-${plan.id}`}
                  className="flex flex-col justify-between rounded-3xl border border-[#e4e6f0] bg-white p-5 shadow-sm"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-bold text-white"
                        style={{ backgroundColor: plan.colourTag || "#5B3DF5" }}
                      >
                        {plan.category || "Nightlife & Social"}
                      </span>
                      <span className="text-xs font-semibold text-[#5e6473]">
                        {plan.durationDays} days
                      </span>
                    </div>
                    <h3 className="mt-3 text-lg font-extrabold text-[#111322]">{plan.name}</h3>
                    {plan.organizationName ? (
                      <p className="text-xs font-semibold text-[#5b3df5]">{plan.organizationName}</p>
                    ) : null}
                    <p className="mt-2 text-xs leading-relaxed text-[#5e6473]">{plan.description}</p>
                    {plan.capacity ? (
                      <p className="mt-2 text-[11px] font-semibold text-slate-600">
                        Limited circle capacity: {plan.capacity} members
                      </p>
                    ) : null}
                    <ul className="mt-3 space-y-1 text-xs text-slate-700">
                      {plan.perks.map((perk) => (
                        <li key={perk}>• {perk}</li>
                      ))}
                    </ul>
                  </div>

                  <div className="mt-5 border-t border-[#e4e6f0] pt-4">
                    <div className="flex items-baseline justify-between">
                      <span className="text-2xl font-extrabold text-[#111322]">
                        {formatInr(plan.priceInr)}
                      </span>
                      <span className="text-[11px] text-[#5e6473]">
                        {(plan.accessLinks?.length ?? 1)} protected group link{(plan.accessLinks?.length ?? 1) > 1 ? "s" : ""}
                      </span>
                    </div>
                    <button
                      type="button"
                      disabled={busy || (productionMode && !demoMode && plan.priceInr > 0 && !plan.directUpiConfigured)}
                      onClick={() => {
                        setCheckoutPlan(plan);
                        if (!verifiedUser) {
                          setPendingPlanId(plan.id);
                          return;
                        }
                        void initiateCheckout(plan.id, demoMode);
                      }}
                      data-testid={`join-plan-${plan.id}`}
                      className="mt-3 w-full rounded-xl bg-[#5b3df5] py-2.5 text-sm font-bold text-white transition hover:bg-[#4b2fe0] disabled:cursor-not-allowed disabled:bg-slate-300"
                    >
                      {productionMode && !demoMode && plan.priceInr > 0 && !plan.directUpiConfigured
                        ? "Direct UPI Unavailable (Not Configured)"
                        : verifiedUser
                          ? demoMode
                            ? `Join in Demo (${formatInr(plan.priceInr)})`
                            : `Get Exclusive Access (${formatInr(plan.priceInr)})`
                          : "Verify Mobile via WhatsApp OTP & Join"}
                    </button>
                    {checkoutPlan?.id === plan.id && demoMode ? (
                      <p className="mt-1.5 text-center text-[10px] font-semibold text-amber-800">
                        DEMO DATA: Simulated activation only
                      </p>
                    ) : null}
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>

        {/* My Exclusive Access Wallet */}
        <section
          id="my-exclusive-access"
          className="space-y-4 rounded-3xl border border-[#e4e6f0] bg-white p-6 shadow-sm"
          data-testid="my-exclusive-access-wallet"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-extrabold text-[#111322]">My Exclusive Access Wallet</h2>
              <p className="text-xs text-[#5e6473]">
                Your active circles, downloadable passes, renewal status, and protected community links.
              </p>
            </div>
            {verifiedUser ? (
              <span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-bold text-emerald-900">
                Verified: {verifiedUser.phone}
              </span>
            ) : null}
          </div>

          {!verifiedUser ? (
            <InlinePhoneOtpGate
              title="Sign in with Phone OTP to view your Exclusive Access passes"
              subtitle="Only verified mobile holders can unlock active private group invite links."
              actionLabel="Unlock My Wallet"
              verifiedUser={verifiedUser}
              onVerified={(u) => {
                setVerifiedUser(u);
                void loadData();
              }}
              compact
              testIdPrefix="wallet-otp"
            />
          ) : myMemberships.length === 0 ? (
            <p className="text-sm text-[#5e6473]">
              You haven&apos;t joined any Exclusive Access circles with {verifiedUser.phone} yet.
            </p>
          ) : (
            <div className="grid gap-4 md:grid-cols-2">
              {myMemberships.map((m) => (
                <div
                  key={m.id}
                  data-testid={`membership-pass-${m.id}`}
                  className="flex flex-col justify-between gap-4 rounded-2xl border border-[#e4e6f0] bg-[#f7f6fc] p-4 sm:flex-row"
                >
                  <div className="min-w-0 flex-1 space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase ${
                          m.status === "ACTIVE"
                            ? "bg-emerald-100 text-emerald-900"
                            : m.status === "PENDING_PAYMENT"
                            ? "bg-amber-100 text-amber-900"
                            : "bg-rose-100 text-rose-900"
                        }`}
                      >
                        {m.status}
                      </span>
                      {m.planCategory ? (
                        <span
                          className="rounded-full px-2 py-0.5 text-[10px] font-bold text-white"
                          style={{ backgroundColor: m.planColourTag || "#5B3DF5" }}
                        >
                          {m.planCategory}
                        </span>
                      ) : null}
                    </div>
                    <h3 className="text-base font-extrabold text-[#111322]">
                      {m.planName ?? "Exclusive Access Pass"}
                    </h3>
                    <p className="text-xs text-[#5e6473]">
                      Ref <span className="font-mono font-bold">{m.referenceCode}</span>
                      {m.expiresAt ? ` · Valid until ${new Date(m.expiresAt).toLocaleDateString("en-IN")}` : ""}
                    </p>

                    {m.status === "ACTIVE" ? (
                      <div className="space-y-1.5 pt-1">
                        <div className="text-[11px] font-bold uppercase text-emerald-800">
                          Protected Community Links
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {(m.accessLinks && m.accessLinks.length > 0
                            ? m.accessLinks
                            : m.privateInviteUrl
                            ? [{ id: "primary", platform: "WHATSAPP_GROUP" as const, label: "Primary Group", inviteUrl: m.privateInviteUrl }]
                            : []
                          ).map((lnk) => (
                            <a
                              key={lnk.id}
                              href={lnk.inviteUrl}
                              target="_blank"
                              rel="noreferrer"
                              data-testid={`protected-link-${lnk.id}`}
                              className="inline-flex items-center rounded-xl bg-[#5b3df5] px-3 py-1.5 text-xs font-bold text-white"
                            >
                              {lnk.label} →
                            </a>
                          ))}
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-2 pt-1">
                        <p className="text-xs font-medium text-slate-600">
                          {m.status === "EXPIRED"
                            ? "Pass expired — private group links are locked until renewed."
                            : m.status === "REJECTED"
                            ? `Access revoked${m.revokedReason ? `: ${m.revokedReason}` : "."}`
                            : "Private group links remain locked until payment is verified."}
                        </p>
                        {(m.status === "EXPIRED" || m.status === "REJECTED") ? (
                          <button
                            type="button"
                            onClick={() => void initiateCheckout(m.planId, demoMode)}
                            className="rounded-xl bg-[#111322] px-3 py-1.5 text-xs font-bold text-white"
                          >
                            Renew Exclusive Access
                          </button>
                        ) : null}
                      </div>
                    )}
                  </div>

                  {m.status === "ACTIVE" ? <DownloadableAccessPass m={m} /> : null}
                </div>
              ))}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
