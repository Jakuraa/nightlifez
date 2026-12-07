"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { SEED_CITIES, type MembershipRecord } from "@nightlifez/shared";
import { AppHeader } from "@/components/AppHeader";
import { InlinePhoneOtpGate, type VerifiedPhoneUser } from "@/components/InlinePhoneOtpGate";
import { EmptyState } from "@/components/ui/EmptyState";
import { MembershipCard } from "@/components/ui/MembershipCard";
import { MembershipFilters, type WalletCounts, type WalletFilterTab } from "@/components/ui/MembershipFilters";
import { normalizeMembershipStatus } from "@/components/ui/MembershipStatus";

export default function MembershipsWalletPage() {
  const [memberships, setMemberships] = useState<MembershipRecord[]>([]);
  const [verifiedUser, setVerifiedUser] = useState<VerifiedPhoneUser | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<WalletFilterTab>("ALL");
  const [showArchived, setShowArchived] = useState(false);

  const loadWallet = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/exclusive-access?scope=wallet", { cache: "no-store" });
      if (res.status === 401) {
        setMemberships([]);
        return;
      }
      if (res.ok) {
        const data = await res.json();
        setMemberships(data.memberships ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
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
          void loadWallet();
        } else {
          setLoading(false);
        }
      })
      .catch(() => {
        setLoading(false);
      })
      .finally(() => {
        setAuthChecked(true);
      });
  }, [loadWallet]);

  const counts = useMemo<WalletCounts>(() => {
    const c: WalletCounts = { ALL: memberships.length, ACTIVE: 0, PENDING: 0, EXPIRED: 0, REJECTED: 0 };
    for (const m of memberships) {
      c[normalizeMembershipStatus(m.status)] += 1;
    }
    return c;
  }, [memberships]);

  const primaryMemberships = useMemo(() => {
    if (activeTab === "ALL") {
      return memberships.filter((m) => {
        const s = normalizeMembershipStatus(m.status);
        return s === "ACTIVE" || s === "PENDING";
      });
    }
    return memberships.filter((m) => normalizeMembershipStatus(m.status) === activeTab);
  }, [memberships, activeTab]);

  const secondaryMemberships = useMemo(() => {
    if (activeTab !== "ALL") return [];
    return memberships.filter((m) => {
      const s = normalizeMembershipStatus(m.status);
      return s === "EXPIRED" || s === "REJECTED";
    });
  }, [memberships, activeTab]);

  // Sort active passes before pending
  const sortedPrimary = useMemo(() => {
    return [...primaryMemberships].sort((a, b) => {
      const sa = normalizeMembershipStatus(a.status) === "ACTIVE" ? 0 : 1;
      const sb = normalizeMembershipStatus(b.status) === "ACTIVE" ? 0 : 1;
      return sa - sb;
    });
  }, [primaryMemberships]);

  return (
    <div className="min-h-screen bg-[#f7f6fc] pb-16">
      <AppHeader cities={SEED_CITIES} />

      <main
        className="mx-auto max-w-4xl space-y-6 px-3 py-6 sm:px-6 sm:py-8"
        data-testid="my-exclusive-access-wallet"
      >
        {/* Header */}
        <section className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
          <div>
            <Link
              href="/exclusive-access"
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#5b3df5] hover:underline"
            >
              ← Explore Exclusive Access
            </Link>
            <h1 className="mt-1.5 text-2xl font-extrabold tracking-tight text-[#111319] sm:text-3xl">
              My Memberships
            </h1>
            <p className="mt-1 text-sm text-[#555c6e]">
              Manage your communities and private access.
            </p>
          </div>
          {verifiedUser ? (
            <span className="inline-flex items-center self-start rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-800 sm:self-auto">
              Verified · {verifiedUser.phone}
            </span>
          ) : null}
        </section>

        {!authChecked || loading ? (
          <div className="space-y-3">
            {[1, 2].map((i) => (
              <div key={i} className="h-28 animate-pulse rounded-2xl border border-[#e5e3f1] bg-white p-5" />
            ))}
          </div>
        ) : !verifiedUser ? (
          <section className="rounded-2xl border border-[#e5e3f1] bg-white p-5 shadow-xs sm:p-6">
            <InlinePhoneOtpGate
              title="Verify your mobile number to open My Memberships"
              subtitle="Only verified mobile holders can access active membership passes and private community links."
              actionLabel="Unlock My Memberships"
              verifiedUser={verifiedUser}
              onVerified={(u) => {
                setVerifiedUser(u);
                void loadWallet();
              }}
              compact
              testIdPrefix="wallet-otp"
            />
          </section>
        ) : memberships.length === 0 ? (
          <EmptyState
            title="No memberships yet"
            description="Join an Exclusive Access community to receive your digital pass and private group links."
            actionHref="/exclusive-access"
            actionLabel="Explore Exclusive Access"
          />
        ) : (
          <>
            {/* Top summary */}
            <section
              aria-label="Membership summary"
              className="grid grid-cols-3 gap-2.5 sm:gap-4"
            >
              <div className="rounded-2xl border border-[#e5e3f1] bg-white p-3.5 sm:p-4">
                <p className="text-[11px] font-medium text-[#555c6e] sm:text-xs">Active</p>
                <p className="mt-1 text-xl font-extrabold text-[#111319] sm:text-2xl">{counts.ACTIVE}</p>
              </div>
              <div className="rounded-2xl border border-[#e5e3f1] bg-white p-3.5 sm:p-4">
                <p className="text-[11px] font-medium text-[#555c6e] sm:text-xs">Pending</p>
                <p className="mt-1 text-xl font-extrabold text-amber-700 sm:text-2xl">{counts.PENDING}</p>
              </div>
              <div className="rounded-2xl border border-[#e5e3f1] bg-white p-3.5 sm:p-4">
                <p className="text-[11px] font-medium text-[#555c6e] sm:text-xs">Expired</p>
                <p className="mt-1 text-xl font-extrabold text-[#555c6e] sm:text-2xl">{counts.EXPIRED}</p>
              </div>
            </section>

            {/* Filters */}
            <MembershipFilters activeTab={activeTab} onChange={setActiveTab} counts={counts} />

            {/* Primary Membership List */}
            {sortedPrimary.length > 0 ? (
              <section className="space-y-3" aria-label="Memberships">
                {sortedPrimary.map((m) => (
                  <MembershipCard key={m.id} membership={m} />
                ))}
              </section>
            ) : activeTab !== "ALL" ? (
              <EmptyState
                title={`No ${activeTab.toLowerCase()} memberships`}
                description="Switch to All to view your other community passes."
                actionLabel="Show all"
                onAction={() => setActiveTab("ALL")}
              />
            ) : null}

            {/* Secondary Collapsed/Grouped Expired & Rejected on ALL view */}
            {activeTab === "ALL" && secondaryMemberships.length > 0 ? (
              <section className="pt-2">
                {sortedPrimary.length > 0 ? (
                  <div className="rounded-2xl border border-[#e5e3f1] bg-white/80 p-4">
                    <button
                      type="button"
                      onClick={() => setShowArchived((v) => !v)}
                      aria-expanded={showArchived}
                      data-testid="toggle-past-memberships"
                      className="flex w-full items-center justify-between text-left text-xs font-bold text-[#555c6e] hover:text-[#111319]"
                    >
                      <span>
                        Past &amp; inactive memberships ({secondaryMemberships.length})
                      </span>
                      <span>{showArchived ? "Hide" : "Show"}</span>
                    </button>
                    {showArchived ? (
                      <div className="mt-3 space-y-3">
                        {secondaryMemberships.map((m) => (
                          <MembershipCard key={m.id} membership={m} secondary />
                        ))}
                      </div>
                    ) : null}
                  </div>
                ) : (
                  <div className="space-y-3">
                    <h2 className="text-xs font-bold uppercase tracking-wider text-[#555c6e]">
                      Past &amp; inactive memberships
                    </h2>
                    {secondaryMemberships.map((m) => (
                      <MembershipCard key={m.id} membership={m} secondary />
                    ))}
                  </div>
                )}
              </section>
            ) : null}
          </>
        )}
      </main>
    </div>
  );
}
