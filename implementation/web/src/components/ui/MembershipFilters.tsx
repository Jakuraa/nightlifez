"use client";

export type WalletFilterTab = "ALL" | "ACTIVE" | "PENDING" | "EXPIRED" | "REJECTED";

export interface WalletCounts {
  ALL: number;
  ACTIVE: number;
  PENDING: number;
  EXPIRED: number;
  REJECTED: number;
}

const TABS: Array<{ key: WalletFilterTab; label: string }> = [
  { key: "ALL", label: "All" },
  { key: "ACTIVE", label: "Active" },
  { key: "PENDING", label: "Pending" },
  { key: "EXPIRED", label: "Expired" },
  { key: "REJECTED", label: "Rejected" }
];

export function MembershipFilters({
  activeTab,
  onChange,
  counts
}: {
  activeTab: WalletFilterTab;
  onChange: (tab: WalletFilterTab) => void;
  counts: WalletCounts;
}) {
  return (
    <div
      role="tablist"
      aria-label="Filter memberships by status"
      className="flex gap-1.5 overflow-x-auto pb-1 no-scrollbar"
    >
      {TABS.map((t) => {
        const selected = activeTab === t.key;
        const count = counts[t.key];
        return (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={selected}
            data-testid={`wallet-filter-${t.key.toLowerCase()}`}
            onClick={() => onChange(t.key)}
            className={`inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-xs font-semibold transition ${
              selected
                ? "border-[#5b3df5] bg-[#5b3df5] text-white"
                : "border-[#e5e3f1] bg-white text-[#555c6e] hover:border-[#5b3df5] hover:text-[#111319]"
            }`}
          >
            <span>{t.label}</span>
            <span
              className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                selected ? "bg-white/20 text-white" : "bg-[#f3f2fa] text-[#555c6e]"
              }`}
            >
              {count}
            </span>
          </button>
        );
      })}
    </div>
  );
}
