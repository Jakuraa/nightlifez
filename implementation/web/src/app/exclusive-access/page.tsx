"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { SEED_CITIES, type MembershipPlan } from "@nightlifez/shared";
import { AppHeader } from "@/components/AppHeader";
import { CategoryTag } from "@/components/ui/CategoryTag";
import { EmptyState } from "@/components/ui/EmptyState";
import { OrganiserIdentity } from "@/components/ui/OrganiserIdentity";
import { PriceDisplay } from "@/components/ui/PriceDisplay";

export default function ExclusiveAccessPage() {
  const [plans, setPlans] = useState<MembershipPlan[]>([]);
  const [demoMode, setDemoMode] = useState(false);
  const [productionMode, setProductionMode] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedCategory, setSelectedCategory] = useState<string>("all");
  const [selectedOrganiser, setSelectedOrganiser] = useState<string>("all");
  const [mobileFilterOpen, setMobileFilterOpen] = useState(false);
  const [loading, setLoading] = useState(true);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/exclusive-access", { cache: "no-store" });
      if (res.ok) {
        const data = await res.json();
        setPlans(data.plans ?? []);
        setDemoMode(Boolean(data.demoMode));
        setProductionMode(Boolean(data.productionMode));
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const categories = useMemo(() => {
    return Array.from(new Set(plans.map((p) => p.category || "Nightlife & Social")));
  }, [plans]);

  const organisers = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of plans) {
      if (p.organizationId && p.organizationName) {
        map.set(p.organizationId, p.organizationName);
      }
    }
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [plans]);

  const visiblePlans = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return plans.filter((p) => {
      if (selectedCategory !== "all" && (p.category || "Nightlife & Social") !== selectedCategory) return false;
      if (selectedOrganiser !== "all" && p.organizationId !== selectedOrganiser) return false;
      if (q) {
        const hay = `${p.name} ${p.description} ${p.organizationName ?? ""} ${p.category ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [plans, selectedCategory, selectedOrganiser, searchQuery]);

  const activeFilterCount =
    (selectedCategory !== "all" ? 1 : 0) + (selectedOrganiser !== "all" ? 1 : 0) + (searchQuery.trim() ? 1 : 0);

  return (
    <div className="min-h-screen bg-[#f7f6fc] pb-16">
      <AppHeader cities={SEED_CITIES} />

      <main className="mx-auto max-w-6xl space-y-6 px-3 py-6 sm:px-6 sm:py-8">
        {/* Page Header */}
        <section className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
          <div>
            <h1 className="text-2xl font-extrabold tracking-tight text-[#111319] sm:text-3xl">
              Exclusive Access
            </h1>
            <p className="mt-1 max-w-xl text-sm text-[#555c6e]">
              Discover curated communities, private circles, and member-only access across India.
            </p>
          </div>
          <Link
            href="/exclusive-access/wallet"
            data-testid="open-memberships-wallet"
            className="inline-flex min-h-10 shrink-0 items-center justify-center gap-2 self-start rounded-full border border-[#e5e3f1] bg-white px-4 text-xs font-bold text-[#111319] shadow-xs transition hover:border-[#5b3df5] hover:text-[#5b3df5] sm:self-auto"
          >
            <span>My Memberships</span>
            <span aria-hidden="true">→</span>
          </Link>
        </section>

        {/* Search & Filters */}
        <section className="space-y-3 rounded-2xl border border-[#e5e3f1] bg-white p-3.5 shadow-xs sm:p-4">
          <div className="flex items-center gap-2.5">
            <div className="flex min-h-10 flex-1 items-center gap-2 rounded-full border border-[#e5e3f1] bg-[#f7f6fc] px-3.5 focus-within:border-[#5b3df5] focus-within:bg-white">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#555c6e" strokeWidth="2" aria-hidden="true">
                <circle cx="11" cy="11" r="8" />
                <path d="m21 21-4.3-4.3" />
              </svg>
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search communities, clubs, or organisers..."
                aria-label="Search Exclusive Access communities"
                className="min-w-0 flex-1 bg-transparent text-xs text-[#111319] placeholder:text-[#555c6e] outline-none sm:text-sm"
              />
            </div>

            {organisers.length > 1 ? (
              <select
                aria-label="Filter by organiser"
                value={selectedOrganiser}
                onChange={(e) => setSelectedOrganiser(e.target.value)}
                className="hidden min-h-10 rounded-full border border-[#e5e3f1] bg-[#f7f6fc] px-3.5 text-xs font-semibold text-[#111319] outline-none focus:border-[#5b3df5] sm:block"
              >
                <option value="all">All organisers</option>
                {organisers.map((org) => (
                  <option key={org.id} value={org.id}>
                    {org.name}
                  </option>
                ))}
              </select>
            ) : null}

            {organisers.length > 1 ? (
              <button
                type="button"
                onClick={() => setMobileFilterOpen(true)}
                className="inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-full border border-[#e5e3f1] bg-[#f7f6fc] px-3.5 text-xs font-semibold text-[#111319] sm:hidden"
              >
                <span>Filters</span>
                {activeFilterCount > 0 ? (
                  <span className="rounded-full bg-[#5b3df5] px-1.5 py-0.5 text-[10px] font-bold text-white">
                    {activeFilterCount}
                  </span>
                ) : null}
              </button>
            ) : null}
          </div>

          {/* Category chips (horizontally scrollable on mobile) */}
          <div className="flex items-center gap-2 overflow-x-auto pb-0.5 no-scrollbar">
            <button
              type="button"
              onClick={() => setSelectedCategory("all")}
              className={`min-h-8 shrink-0 rounded-full px-3.5 text-xs font-semibold transition ${
                selectedCategory === "all"
                  ? "bg-[#5b3df5] text-white"
                  : "border border-[#e5e3f1] bg-[#f7f6fc] text-[#555c6e] hover:text-[#111319]"
              }`}
            >
              All
            </button>
            {categories.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setSelectedCategory(cat)}
                className={`min-h-8 shrink-0 rounded-full px-3.5 text-xs font-semibold transition ${
                  selectedCategory === cat
                    ? "bg-[#5b3df5] text-white"
                    : "border border-[#e5e3f1] bg-[#f7f6fc] text-[#555c6e] hover:text-[#111319]"
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        </section>

        {/* Discovery Grid */}
        <section aria-label="Available Exclusive Access communities">
          {loading ? (
            <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
              {[1, 2, 3].map((i) => (
                <div
                  key={i}
                  className="h-72 animate-pulse rounded-2xl border border-[#e5e3f1] bg-white p-5"
                />
              ))}
            </div>
          ) : visiblePlans.length === 0 ? (
            <EmptyState
              title="No communities match your filters"
              description="Try clearing your search or switching to all categories to explore available circles."
              actionLabel={activeFilterCount > 0 ? "Reset filters" : undefined}
              onAction={
                activeFilterCount > 0
                  ? () => {
                      setSearchQuery("");
                      setSelectedCategory("all");
                      setSelectedOrganiser("all");
                    }
                  : undefined
              }
            />
          ) : (
            <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
              {visiblePlans.map((plan) => {
                const linkCount = plan.accessLinks?.length ?? 1;
                const paymentUnavailable =
                  productionMode && !demoMode && plan.priceInr > 0 && !plan.directUpiConfigured;

                return (
                  <article
                    key={plan.id}
                    data-testid={`exclusive-plan-${plan.id}`}
                    className="flex flex-col justify-between overflow-hidden rounded-2xl border border-[#e5e3f1] bg-white shadow-xs transition hover:border-[#d3cef0] hover:shadow-md"
                  >
                    <div>
                      {plan.organizationLogoUrl ? (
                        <div className="relative h-28 w-full overflow-hidden bg-[#111319]">
                          <img
                            src={plan.organizationLogoUrl}
                            alt={plan.organizationName ?? plan.name}
                            className="h-full w-full object-cover"
                          />
                        </div>
                      ) : null}

                      <div className="space-y-3 p-5">
                        <div className="flex items-center justify-between gap-2">
                          <CategoryTag label={plan.category || "Nightlife & Social"} tone="violet" />
                          <span className="text-xs font-medium text-[#555c6e]">
                            {plan.durationDays} days
                          </span>
                        </div>

                        <div>
                          <h2 className="text-lg font-extrabold leading-snug text-[#111319]">
                            {plan.name}
                          </h2>
                          {plan.organizationName ? (
                            <div className="mt-1.5">
                              <OrganiserIdentity
                                name={plan.organizationName}
                                slug={plan.organizationSlug}
                                logoUrl={plan.organizationLogoUrl}
                                size="sm"
                              />
                            </div>
                          ) : null}
                        </div>

                        <p className="line-clamp-2 text-xs leading-relaxed text-[#555c6e]">
                          {plan.description}
                        </p>

                        {plan.perks.length > 0 ? (
                          <ul className="space-y-1 text-xs text-[#111319]">
                            {plan.perks.slice(0, 3).map((perk) => (
                              <li key={perk} className="flex items-start gap-2">
                                <span className="text-[#5b3df5]" aria-hidden="true">✓</span>
                                <span className="line-clamp-1">{perk}</span>
                              </li>
                            ))}
                          </ul>
                        ) : null}
                      </div>
                    </div>

                    <div className="border-t border-[#e5e3f1] bg-[#faf9fd] px-5 py-4">
                      <div className="flex items-baseline justify-between gap-2">
                        <PriceDisplay amountInr={plan.priceInr} size="lg" />
                        <span className="text-[11px] font-medium text-[#555c6e]">
                          {linkCount} protected group{linkCount > 1 ? "s" : ""}
                          {plan.capacity ? ` · Cap ${plan.capacity}` : ""}
                        </span>
                      </div>

                      {paymentUnavailable ? (
                        <p className="mt-3 rounded-full bg-slate-100 py-2.5 text-center text-xs font-semibold text-slate-500">
                          Online payment not set up yet
                        </p>
                      ) : (
                        <Link
                          href={`/exclusive-access/join/${encodeURIComponent(plan.id)}`}
                          data-testid={`join-plan-${plan.id}`}
                          className="mt-3 flex min-h-11 w-full items-center justify-center rounded-full bg-[#5b3df5] text-sm font-bold text-white transition hover:bg-[#4629d9]"
                        >
                          Join community
                        </Link>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      </main>

      {/* Mobile bottom sheet for organiser filter */}
      {mobileFilterOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-end bg-black/40 sm:hidden"
          onClick={() => setMobileFilterOpen(false)}
        >
          <div
            className="w-full rounded-t-3xl bg-white p-5 pb-8 shadow-xl nlz-safe-bottom"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[#e5e3f1] pb-3">
              <h3 className="text-base font-bold text-[#111319]">Filter by organiser</h3>
              <button
                type="button"
                onClick={() => setMobileFilterOpen(false)}
                className="text-xs font-bold text-[#5b3df5]"
              >
                Done
              </button>
            </div>
            <div className="mt-3 max-h-64 space-y-1.5 overflow-y-auto">
              <button
                type="button"
                onClick={() => {
                  setSelectedOrganiser("all");
                  setMobileFilterOpen(false);
                }}
                className={`flex min-h-11 w-full items-center justify-between rounded-xl px-3 text-sm font-semibold ${
                  selectedOrganiser === "all" ? "bg-[#efeafe] text-[#5b3df5]" : "text-[#111319]"
                }`}
              >
                <span>All organisers</span>
              </button>
              {organisers.map((org) => (
                <button
                  key={org.id}
                  type="button"
                  onClick={() => {
                    setSelectedOrganiser(org.id);
                    setMobileFilterOpen(false);
                  }}
                  className={`flex min-h-11 w-full items-center justify-between rounded-xl px-3 text-sm font-semibold ${
                    selectedOrganiser === org.id ? "bg-[#efeafe] text-[#5b3df5]" : "text-[#111319]"
                  }`}
                >
                  <span>{org.name}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
