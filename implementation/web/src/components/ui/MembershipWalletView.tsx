"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { MembershipRecord } from "@nightlifez/shared";
import { InlinePhoneOtpGate, type VerifiedPhoneUser } from "@/components/InlinePhoneOtpGate";
import { EmptyState } from "./EmptyState";
import { MembershipCard } from "./MembershipCard";
import { MembershipFilters, type WalletCounts, type WalletFilterTab } from "./MembershipFilters";
import { normalizeMembershipStatus } from "./MembershipStatus";
import { getClientSession } from "@/lib/clientSession";

function sortTimestamp(m: MembershipRecord): number {
  const exp = m.expiresAt ? Date.parse(m.expiresAt) : NaN;
  if (!Number.isNaN(exp)) return exp;
  const created = Date.parse(m.createdAt);
  return Number.isNaN(created) ? 0 : created;
}

const EMPTY_COPY: Record<WalletFilterTab, { title: string; description: string }> = {
  ALL: {
    title: "No memberships yet",
    description: "Join an Exclusive Access community to receive your digital pass and private group links."
  },
  ACTIVE: {
    title: "No active memberships",
    description: "Active passes will appear here with your QR code and private community links."
  },
  PENDING: {
    title: "No pending approvals",
    description: "Passes awaiting UPI payment or organiser verification appear here."
  },
  EXPIRED: {
    title: "No expired memberships",
    description: "Expired community passes appear here when their validity period ends."
  },
  REJECTED: {
    title: "No rejected memberships",
    description: "Declined or revoked pass requests appear here with organiser notes."
  }
};

export function MembershipWalletView({
  embedded = false,
  onCountChange
}: {
  embedded?: boolean;
  onCountChange?: (total: number) => void;
}) {
  const [memberships, setMemberships] = useState<MembershipRecord[]>([]);
  const [activePlanIds, setActivePlanIds] = useState<Set<string>>(new Set());
  const [activePlanIdsLoaded, setActivePlanIdsLoaded] = useState(false);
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
        setActivePlanIds(new Set());
        setActivePlanIdsLoaded(false);
        onCountChange?.(0);
        return;
      }
      if (res.ok) {
        const data = await res.json();
        const list = (data.memberships ?? []) as MembershipRecord[];
        setMemberships(list);
        setActivePlanIds(new Set(Array.isArray(data.activePlanIds) ? data.activePlanIds : []));
        setActivePlanIdsLoaded(true);
        onCountChange?.(list.length);
      }
    } finally {
      setLoading(false);
    }
  }, [onCountChange]);

  useEffect(() => {
    // No request without the nlz_si hint; one shared lookup per tab otherwise.
    getClientSession()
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

  const { activeList, pendingList, historicalList, filteredList } = useMemo(() => {
    const active = memberships
      .filter((m) => normalizeMembershipStatus(m.status) === "ACTIVE")
      .sort((a, b) => sortTimestamp(a) - sortTimestamp(b));
    const pending = memberships
      .filter((m) => normalizeMembershipStatus(m.status) === "PENDING")
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    const historical = memberships
      .filter((m) => {
        const s = normalizeMembershipStatus(m.status);
        return s === "EXPIRED" || s === "REJECTED";
      })
      .sort((a, b) => sortTimestamp(b) - sortTimestamp(a));

    const filtered =
      activeTab === "ACTIVE"
        ? active
        : activeTab === "PENDING"
        ? pending
        : activeTab === "EXPIRED"
        ? historical.filter((m) => normalizeMembershipStatus(m.status) === "EXPIRED")
        : activeTab === "REJECTED"
        ? historical.filter((m) => normalizeMembershipStatus(m.status) === "REJECTED")
        : [...active, ...pending];

    return {
      activeList: active,
      pendingList: pending,
      historicalList: historical,
      filteredList: filtered
    };
  }, [memberships, activeTab]);

  const canRenewPlan = (planId: string) => activePlanIdsLoaded && activePlanIds.has(planId);

  return (
    <div className="space-y-5" data-testid="my-exclusive-access-wallet">
      {!embedded ? (
        <section className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
          <div>
            <Link prefetch={false}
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
      ) : null}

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
      ) : (
        <>
          {/* Summary */}
          <section
            aria-label="Membership summary"
            data-testid="wallet-summary"
            className="grid grid-cols-2 gap-2.5 sm:grid-cols-5 sm:gap-3"
          >
            <div className="rounded-2xl border border-[#e5e3f1] bg-white p-3.5">
              <p className="text-[11px] font-medium text-[#555c6e]">Total passes</p>
              <p className="mt-1 text-xl font-extrabold text-[#111319]" data-testid="summary-total">
                {counts.ALL}
              </p>
            </div>
            <div className="rounded-2xl border border-[#e5e3f1] bg-white p-3.5">
              <p className="text-[11px] font-medium text-[#555c6e]">Active</p>
              <p className="mt-1 text-xl font-extrabold text-emerald-700" data-testid="summary-active">
                {counts.ACTIVE}
              </p>
            </div>
            <div className="rounded-2xl border border-[#e5e3f1] bg-white p-3.5">
              <p className="text-[11px] font-medium text-[#555c6e]">Pending approval</p>
              <p className="mt-1 text-xl font-extrabold text-amber-700" data-testid="summary-pending">
                {counts.PENDING}
              </p>
            </div>
            <div className="rounded-2xl border border-[#e5e3f1] bg-white p-3.5">
              <p className="text-[11px] font-medium text-[#555c6e]">Expired</p>
              <p className="mt-1 text-xl font-extrabold text-[#555c6e]" data-testid="summary-expired">
                {counts.EXPIRED}
              </p>
            </div>
            <div className="col-span-2 rounded-2xl border border-[#e5e3f1] bg-white p-3.5 sm:col-span-1">
              <p className="text-[11px] font-medium text-[#555c6e]">Rejected</p>
              <p className="mt-1 text-xl font-extrabold text-rose-700" data-testid="summary-rejected">
                {counts.REJECTED}
              </p>
            </div>
          </section>

          {/* Filters */}
          <MembershipFilters activeTab={activeTab} onChange={setActiveTab} counts={counts} />

          {/* Empty state when total is 0 or filtered list is empty */}
          {memberships.length === 0 ? (
            <EmptyState
              title={EMPTY_COPY.ALL.title}
              description={EMPTY_COPY.ALL.description}
              actionHref="/exclusive-access"
              actionLabel="Explore Exclusive Access"
            />
          ) : activeTab === "ALL" ? (
            <div className="space-y-5">
              {activeList.length > 0 ? (
                <section className="space-y-3" aria-label="Active memberships">
                  <h2 className="text-xs font-bold uppercase tracking-wider text-[#555c6e]">
                    Active ({activeList.length})
                  </h2>
                  <div className="grid gap-3">
                    {activeList.map((m) => (
                      <MembershipCard key={m.id} membership={m} canRenew={canRenewPlan(m.planId)} />
                    ))}
                  </div>
                </section>
              ) : null}

              {pendingList.length > 0 ? (
                <section className="space-y-3" aria-label="Pending approval memberships">
                  <h2 className="text-xs font-bold uppercase tracking-wider text-[#555c6e]">
                    Pending approval ({pendingList.length})
                  </h2>
                  <div className="grid gap-3">
                    {pendingList.map((m) => (
                      <MembershipCard key={m.id} membership={m} canRenew={canRenewPlan(m.planId)} />
                    ))}
                  </div>
                </section>
              ) : null}

              {historicalList.length > 0 ? (
                <section className="pt-1" aria-label="Historical memberships">
                  {activeList.length > 0 || pendingList.length > 0 ? (
                    <div className="rounded-2xl border border-[#e5e3f1] bg-white/80 p-4">
                      <button
                        type="button"
                        onClick={() => setShowArchived((v) => !v)}
                        aria-expanded={showArchived}
                        data-testid="toggle-past-memberships"
                        className="flex w-full items-center justify-between text-left text-xs font-bold text-[#555c6e] hover:text-[#111319]"
                      >
                        <span>
                          Past &amp; inactive memberships ({historicalList.length})
                        </span>
                        <span>{showArchived ? "Hide" : "Show"}</span>
                      </button>
                      {showArchived ? (
                        <div className="mt-3 grid gap-3">
                          {historicalList.map((m) => (
                            <MembershipCard key={m.id} membership={m} secondary canRenew={canRenewPlan(m.planId)} />
                          ))}
                        </div>
                      ) : null}
                    </div>
                  ) : (
                    <div className="space-y-3">
                      <h2 className="text-xs font-bold uppercase tracking-wider text-[#555c6e]">
                        Past &amp; inactive memberships ({historicalList.length})
                      </h2>
                      <div className="grid gap-3">
                        {historicalList.map((m) => (
                          <MembershipCard key={m.id} membership={m} secondary canRenew={canRenewPlan(m.planId)} />
                        ))}
                      </div>
                    </div>
                  )}
                </section>
              ) : null}
            </div>
          ) : filteredList.length > 0 ? (
            <section className="grid gap-3" aria-label={`${activeTab.toLowerCase()} memberships`}>
              {filteredList.map((m) => (
                <MembershipCard
                  key={m.id}
                  membership={m}
                  secondary={activeTab === "EXPIRED" || activeTab === "REJECTED"}
                  canRenew={canRenewPlan(m.planId)}
                />
              ))}
            </section>
          ) : (
            <EmptyState
              title={EMPTY_COPY[activeTab].title}
              description={EMPTY_COPY[activeTab].description}
              actionLabel="Show all passes"
              onAction={() => setActiveTab("ALL")}
            />
          )}
        </>
      )}
    </div>
  );
}
