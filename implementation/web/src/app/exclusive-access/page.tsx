"use client";

import Link from "next/link";
import QRCode from "qrcode";
import { useCallback, useEffect, useMemo, useState } from "react";
import { formatInr, SEED_CITIES, type MembershipPlan, type MembershipRecord } from "@nightlifez/shared";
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
  const [loading, setLoading] = useState(true);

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
                    {productionMode && !demoMode && plan.priceInr > 0 && !plan.directUpiConfigured ? (
                      <p className="mt-3 rounded-xl bg-slate-100 py-3 text-center text-sm font-bold text-slate-500">
                        Online payment not set up yet
                      </p>
                    ) : (
                      <Link
                        href={`/exclusive-access/join/${encodeURIComponent(plan.id)}`}
                        data-testid={`join-plan-${plan.id}`}
                        className="mt-3 flex min-h-12 w-full items-center justify-center rounded-xl bg-[#5b3df5] text-sm font-bold text-white transition hover:bg-[#4b2fe0]"
                      >
                        Join · {formatInr(plan.priceInr)}
                      </Link>
                    )}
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
                        {m.status === "PENDING_PAYMENT" || m.status === "AWAITING_VERIFICATION" ? (
                          <Link
                            href={`/checkout/pass/${encodeURIComponent(m.id)}`}
                            data-testid={`continue-pass-${m.id}`}
                            className="inline-flex min-h-11 items-center rounded-xl bg-[#5b3df5] px-4 text-sm font-bold text-white"
                          >
                            {m.status === "PENDING_PAYMENT" ? "Continue to pay" : "See status"}
                          </Link>
                        ) : (
                          <Link
                            href={`/exclusive-access/join/${encodeURIComponent(m.planId)}`}
                            className="inline-flex min-h-11 items-center rounded-xl bg-[#111322] px-4 text-sm font-bold text-white"
                          >
                            Renew Exclusive Access
                          </Link>
                        )}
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
