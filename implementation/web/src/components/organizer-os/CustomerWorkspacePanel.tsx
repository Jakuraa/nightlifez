"use client";

/**
 * Organiser customer workspace (Phase 2 R2). Spec: docs/PHASE2_MASTER_SPEC.md §8.
 * All filtering, masking and pagination happen on the server; this component only
 * renders what /api/organiser/customers* returns for the caller's role.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { formatInr, type Organization, type PulseEvent } from "@nightlifez/shared";

type Json = Record<string, any>;

const PAYMENT_STATE_LABEL: Record<string, string> = {
  VERIFIED: "Verified by organiser",
  FREE: "Free",
  DEMO: "Demo (no payment)",
  AWAITING_VERIFICATION: "UTR submitted — not verified",
  PENDING: "Payment pending",
  REJECTED: "Payment rejected",
  EXPIRED: "Expired unpaid",
  CANCELLED: "Cancelled",
  REFUND_PENDING: "Refund pending",
  REFUNDED: "Refunded"
};

const STATE_TONE: Record<string, string> = {
  VERIFIED: "bg-[#dcfce7] text-[#166534]",
  AWAITING_VERIFICATION: "bg-amber-50 text-amber-900",
  REFUNDED: "bg-[#fee2e2] text-[#991b1b]",
  REFUND_PENDING: "bg-[#fee2e2] text-[#991b1b]",
  REJECTED: "bg-[#fee2e2] text-[#991b1b]"
};

const KIND_LABEL: Record<string, string> = { TICKET: "Tickets", PASS: "Pass", TRIP: "Trip" };

const METRIC_TILES: { key: string; label: string; format: "int" | "inr" | "pct" | "dec" }[] = [
  { key: "payingCustomersInPeriod", label: "Paying customers (period)", format: "int" },
  { key: "firstTimeCustomers", label: "First-time", format: "int" },
  { key: "returningCustomers", label: "Returning", format: "int" },
  { key: "averageOrderValueInr", label: "Avg order value", format: "inr" },
  { key: "purchaseFrequency", label: "Purchases / customer", format: "dec" },
  { key: "historicalValuePerCustomerInr", label: "Value / customer (to date)", format: "inr" },
  { key: "repeatRate", label: "Repeat rate", format: "pct" },
  { key: "retentionRate", label: "Retention vs prev. period", format: "pct" },
  { key: "refundRate", label: "Refund rate", format: "pct" },
  { key: "attendanceRate", label: "Attendance rate", format: "pct" }
];

interface Filters {
  q: string;
  from: string;
  to: string;
  eventId: string;
  productKind: string;
  paymentState: string;
  bookingStatus: string;
}

const EMPTY: Filters = { q: "", from: "", to: "", eventId: "", productKind: "", paymentState: "", bookingStatus: "" };
const PAGE_SIZE = 25;

function fmtMetric(v: unknown, format: "int" | "inr" | "pct" | "dec"): string {
  if (v === null || v === undefined) return "—";
  const n = Number(v);
  if (format === "inr") return formatInr(n);
  if (format === "pct") return `${Math.round(n * 1000) / 10}%`;
  if (format === "dec") return n.toFixed(2);
  return String(n);
}

function fmtDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
}

function fmtDay(iso: string | null | undefined): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

function StateChip({ state }: { state: string }) {
  return (
    <span className={`inline-block rounded-full px-2.5 py-0.5 text-[11px] font-bold ${STATE_TONE[state] ?? "bg-[#f6f7fb] text-[#5e6473]"}`}>
      {PAYMENT_STATE_LABEL[state] ?? state}
    </span>
  );
}

function toQuery(org: string, f: Filters, extra: Record<string, string> = {}): string {
  const qs = new URLSearchParams({ organizationId: org });
  for (const [k, v] of Object.entries(f)) if (v.trim()) qs.set(k, v.trim());
  for (const [k, v] of Object.entries(extra)) qs.set(k, v);
  return qs.toString();
}

export function CustomerWorkspacePanel({ org, events }: { org: Organization; events: PulseEvent[] }) {
  const [draft, setDraft] = useState<Filters>(EMPTY);
  const [applied, setApplied] = useState<Filters>(EMPTY);
  const [sort, setSort] = useState("last_activity");
  const [page, setPage] = useState(1);
  const [list, setList] = useState<Json | null>(null);
  const [metrics, setMetrics] = useState<Json | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [detail, setDetail] = useState<Json | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [exportMsg, setExportMsg] = useState<string | null>(null);
  const panelRef = useRef<HTMLElement>(null);

  // Opened via /organiser?section=customers: on phones the tab bar pushes the panel below the
  // fold, so bring it into view once.
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("section") === "customers") {
      panelRef.current?.scrollIntoView({ block: "start" });
    }
  }, []);

  const loadList = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/organiser/customers?${toQuery(org.id, applied, { sort, page: String(page), pageSize: String(PAGE_SIZE) })}`);
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setList(null);
        setError(
          res.status === 403 && /suspended/i.test(body?.error ?? "")
            ? "This organisation is suspended."
            : res.status === 403
              ? "You don't have access to customer data for this organisation."
              : res.status === 503
                ? "Customer data is temporarily unavailable."
                : body?.error ?? "Could not load customers."
        );
        return;
      }
      setList(body);
    } catch {
      setError("Network error — check your connection and retry.");
    } finally {
      setLoading(false);
    }
  }, [org.id, applied, sort, page]);

  const loadMetrics = useCallback(async () => {
    const extra: Record<string, string> = {};
    if (applied.from) extra.from = applied.from;
    if (applied.to) extra.to = applied.to;
    const qs = new URLSearchParams({ organizationId: org.id, ...extra });
    const res = await fetch(`/api/organiser/customers/metrics?${qs.toString()}`).catch(() => null);
    setMetrics(res && res.ok ? await res.json() : null);
  }, [org.id, applied.from, applied.to]);

  useEffect(() => {
    void loadList();
  }, [loadList]);
  useEffect(() => {
    void loadMetrics();
  }, [loadMetrics]);

  const openDetail = useCallback(
    async (customerId: string) => {
      setDetail({ loadingFor: customerId });
      setDetailError(null);
      setDetailLoading(true);
      try {
        const res = await fetch(`/api/organiser/customers/${encodeURIComponent(customerId)}?organizationId=${encodeURIComponent(org.id)}`);
        const body = await res.json().catch(() => null);
        if (!res.ok) {
          setDetailError(body?.error ?? "Could not load this customer.");
          return;
        }
        setDetail(body);
      } catch {
        setDetailError("Network error — retry.");
      } finally {
        setDetailLoading(false);
      }
    },
    [org.id]
  );

  async function download(type: "customers" | "purchases") {
    setExportMsg(null);
    const res = await fetch(`/api/organiser/customers/export?${toQuery(org.id, applied, { type })}`);
    if (!res.ok) {
      const body = await res.json().catch(() => null);
      setExportMsg(body?.error ?? "Export failed.");
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? `${type}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    setExportMsg(`Exported ${type}. This export was recorded in the audit log.`);
  }

  const caps = list?.capabilities ?? metrics?.capabilities ?? null;
  const total = Number(list?.total ?? 0);
  const firstRow = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const lastRow = Math.min(page * PAGE_SIZE, total);
  const hasFilters = useMemo(() => Object.values(applied).some((v) => v.trim()), [applied]);
  const customers: Json[] = list?.customers ?? [];

  function apply(e?: React.FormEvent) {
    e?.preventDefault();
    setPage(1);
    setApplied({ ...draft });
  }
  function reset() {
    setDraft(EMPTY);
    setApplied(EMPTY);
    setPage(1);
  }

  const input = "min-h-11 w-full rounded-xl border border-[#d6d9e4] bg-white px-3 text-sm text-[#111319]";
  const label = "block text-[11px] font-bold uppercase tracking-wide text-[#5e6473]";

  return (
    <section ref={panelRef} className="scroll-mt-4 space-y-4" data-testid="customers-panel">
      <div className="rounded-2xl border border-[#e4e6f0] bg-white p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-extrabold text-[#111319]">Customers</h2>
            <p className="text-xs text-[#5e6473]">
              Everyone who bought a ticket, pass or trip from {org.name}. Only organiser-verified payments count as paid.
            </p>
          </div>
          {caps?.canExport ? (
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => void download("customers")} data-testid="customers-export-customers"
                className="min-h-11 rounded-xl border border-[#111319] px-3 text-xs font-bold text-[#111319]">
                Export customers (CSV)
              </button>
              <button type="button" onClick={() => void download("purchases")} data-testid="customers-export-purchases"
                className="min-h-11 rounded-xl border border-[#d6d9e4] px-3 text-xs font-bold text-[#111319]">
                Export purchases (CSV)
              </button>
            </div>
          ) : null}
        </div>
        {exportMsg ? <p className="mt-2 text-xs font-semibold text-[#5e6473]" data-testid="customers-export-msg">{exportMsg}</p> : null}
        {caps && !caps.canViewContact ? (
          <p className="mt-3 rounded-xl bg-[#f6f7fb] px-3 py-2 text-xs text-[#5e6473]" data-testid="customers-contact-masked-note">
            Contact details are hidden for your role{caps.eventScoped ? ", and you only see customers of your assigned events" : ""}.
          </p>
        ) : null}
      </div>

      {metrics ? (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5" data-testid="customers-metrics">
          {METRIC_TILES.map((m) => (
            <div key={m.key} className="rounded-2xl border border-[#e4e6f0] bg-white p-3" title={metrics.definitions?.[m.key] ?? ""}
              data-testid={`customers-metric-${m.key}`}>
              <div className="text-[11px] font-bold text-[#5e6473]">{m.label}</div>
              <div className="text-xl font-black text-[#111319]">{fmtMetric(metrics[m.key], m.format)}</div>
              {metrics[m.key] === null ? <div className="text-[10px] text-[#5e6473]">Not enough data in this period</div> : null}
            </div>
          ))}
          <p className="col-span-full text-[11px] text-[#5e6473]">
            Period {metrics.period?.from} to {metrics.period?.to}. Hover a tile for its exact definition.
            {Number(metrics.valueUnavailablePurchases) > 0
              ? ` ${metrics.valueUnavailablePurchases} verified purchase(s) have no recorded amount and are excluded from value metrics.`
              : ""}
          </p>
        </div>
      ) : null}

      <form onSubmit={apply} className="space-y-3 rounded-2xl border border-[#e4e6f0] bg-white p-4" data-testid="customers-filters">
        <label className={label}>
          Search
          <input className={`${input} mt-1`} placeholder="Name, phone, email or booking reference" value={draft.q} maxLength={100}
            onChange={(e) => setDraft({ ...draft, q: e.target.value })} data-testid="customers-search" />
        </label>
        <div className="grid grid-cols-2 gap-2 lg:grid-cols-6">
          <label className={label}>
            From
            <input type="date" className={`${input} mt-1`} value={draft.from} onChange={(e) => setDraft({ ...draft, from: e.target.value })} />
          </label>
          <label className={label}>
            To
            <input type="date" className={`${input} mt-1`} value={draft.to} onChange={(e) => setDraft({ ...draft, to: e.target.value })} />
          </label>
          <label className={label}>
            Event
            <select className={`${input} mt-1`} value={draft.eventId} onChange={(e) => setDraft({ ...draft, eventId: e.target.value })}
              data-testid="customers-filter-event">
              <option value="">All events</option>
              {events.map((ev) => (
                <option key={ev.id} value={ev.id}>{ev.title}</option>
              ))}
            </select>
          </label>
          <label className={label}>
            Product
            <select className={`${input} mt-1`} value={draft.productKind} onChange={(e) => setDraft({ ...draft, productKind: e.target.value })}
              data-testid="customers-filter-product">
              <option value="">All products</option>
              <option value="TICKET">Tickets</option>
              <option value="PASS">Passes</option>
              <option value="TRIP">Trips</option>
            </select>
          </label>
          <label className={label}>
            Payment
            <select className={`${input} mt-1`} value={draft.paymentState} onChange={(e) => setDraft({ ...draft, paymentState: e.target.value })}
              data-testid="customers-filter-payment">
              <option value="">Any payment status</option>
              {Object.entries(PAYMENT_STATE_LABEL).map(([k, v]) => (
                <option key={k} value={k}>{v}</option>
              ))}
            </select>
          </label>
          <label className={label}>
            Booking status
            <select className={`${input} mt-1`} value={draft.bookingStatus} onChange={(e) => setDraft({ ...draft, bookingStatus: e.target.value })}>
              <option value="">Any booking status</option>
              {["CONFIRMED", "AWAITING_PAYMENT_VERIFICATION", "PENDING_APPROVAL", "CANCELLED", "REFUND_PENDING", "REFUNDED", "EXPIRED", "REJECTED", "ACTIVE"].map((s) => (
                <option key={s} value={s}>{s.replace(/_/g, " ").toLowerCase()}</option>
              ))}
            </select>
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="submit" className="min-h-11 rounded-xl bg-[#5b3df5] px-5 text-sm font-extrabold text-white" data-testid="customers-apply">
            Apply
          </button>
          <button type="button" onClick={reset} className="min-h-11 rounded-xl border border-[#d6d9e4] px-4 text-sm font-bold text-[#111319]"
            data-testid="customers-reset">
            Reset
          </button>
          <label className="ml-auto flex items-center gap-2 text-xs font-bold text-[#5e6473]">
            Sort
            <select className="min-h-11 rounded-xl border border-[#d6d9e4] bg-white px-2 text-sm" value={sort}
              onChange={(e) => { setSort(e.target.value); setPage(1); }} data-testid="customers-sort">
              <option value="last_activity">Latest activity</option>
              <option value="value">Highest value</option>
              <option value="first_seen">Newest customers</option>
              <option value="name">Name A–Z</option>
            </select>
          </label>
        </div>
      </form>

      {error ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-[#fee2e2] px-4 py-3 text-sm font-semibold text-[#991b1b]"
          data-testid="customers-error">
          {error}
          <button type="button" onClick={() => void loadList()} className="min-h-11 rounded-xl bg-white px-3 text-xs font-bold">Retry</button>
        </div>
      ) : null}

      {list && !error ? (
        <div className="space-y-3">
          <div className="flex items-center justify-between text-xs font-semibold text-[#5e6473]">
            <span data-testid="customers-total">{total === 0 ? "0 customers" : `${firstRow}–${lastRow} of ${total} customers`}</span>
            {loading ? <span>Loading…</span> : null}
          </div>

          {customers.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[#d6d9e4] bg-white p-6 text-center text-sm text-[#5e6473]" data-testid="customers-empty">
              {hasFilters ? (
                <>
                  No customers match these filters.{" "}
                  <button type="button" onClick={reset} className="font-bold text-[#5b3df5] underline">Reset filters</button>
                </>
              ) : (
                "No customers yet — they appear here after the first booking, pass or trip."
              )}
            </div>
          ) : (
            <>
              {/* Mobile: cards */}
              <ul className="space-y-2 md:hidden">
                {customers.map((c) => (
                  <li key={c.customerId}>
                    <button type="button" onClick={() => void openDetail(c.customerId)} data-testid="customer-card"
                      className="w-full rounded-2xl border border-[#e4e6f0] bg-white p-4 text-left">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="truncate text-base font-bold text-[#111319]">{c.name}</div>
                          <div className="truncate text-xs text-[#5e6473]">{c.phone ?? "No phone"}{c.email ? ` · ${c.email}` : ""}</div>
                        </div>
                        <div className="shrink-0 text-right">
                          <div className="text-sm font-extrabold text-[#111319]">{formatInr(c.verifiedValueInr)}</div>
                          <div className="text-[11px] text-[#5e6473]">{c.verifiedPurchases} paid</div>
                        </div>
                      </div>
                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        <StateChip state={c.latestPaymentState} />
                        {c.productKinds.map((k: string) => (
                          <span key={k} className="rounded-full bg-[#efeafe] px-2 py-0.5 text-[11px] font-bold text-[#5b3df5]">{KIND_LABEL[k] ?? k}</span>
                        ))}
                        <span className="text-[11px] text-[#5e6473]">Last {fmtDay(c.lastActivityAt)}</span>
                      </div>
                    </button>
                  </li>
                ))}
              </ul>

              {/* Desktop/tablet: table */}
              <div className="hidden overflow-x-auto rounded-2xl border border-[#e4e6f0] bg-white md:block">
                <table className="min-w-full text-left text-sm">
                  <thead className="bg-[#f6f7fb] text-[11px] font-bold uppercase tracking-wide text-[#5e6473]">
                    <tr>
                      <th className="px-4 py-3">Customer</th>
                      <th className="px-4 py-3">Products</th>
                      <th className="px-4 py-3 text-right">Paid purchases</th>
                      <th className="px-4 py-3 text-right">Verified value</th>
                      <th className="px-4 py-3">Latest status</th>
                      <th className="px-4 py-3">Last activity</th>
                    </tr>
                  </thead>
                  <tbody>
                    {customers.map((c) => (
                      <tr key={c.customerId} className="cursor-pointer border-t border-[#e4e6f0] hover:bg-[#f6f7fb]" data-testid="customer-row"
                        onClick={() => void openDetail(c.customerId)}>
                        <td className="px-4 py-3">
                          <button type="button" className="text-left font-bold text-[#111319] hover:text-[#5b3df5]">{c.name}</button>
                          <div className="text-xs text-[#5e6473]">{c.phone ?? "No phone"}{c.email ? ` · ${c.email}` : ""}</div>
                          {c.registered ? <span className="text-[10px] font-bold text-[#5b3df5]">account</span> : <span className="text-[10px] text-[#5e6473]">guest</span>}
                        </td>
                        <td className="px-4 py-3 text-xs">{c.productKinds.map((k: string) => KIND_LABEL[k] ?? k).join(", ")}</td>
                        <td className="px-4 py-3 text-right font-semibold">{c.verifiedPurchases}</td>
                        <td className="px-4 py-3 text-right font-extrabold">
                          {formatInr(c.verifiedValueInr)}
                          {c.valueUnavailablePurchases > 0 ? <span className="block text-[10px] font-normal text-[#5e6473]">+{c.valueUnavailablePurchases} without amount</span> : null}
                        </td>
                        <td className="px-4 py-3"><StateChip state={c.latestPaymentState} /></td>
                        <td className="px-4 py-3 text-xs text-[#5e6473]">{fmtDay(c.lastActivityAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {total > PAGE_SIZE ? (
            <div className="flex items-center justify-between gap-2">
              <button type="button" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} data-testid="customers-prev"
                className="min-h-11 rounded-xl border border-[#d6d9e4] bg-white px-4 text-sm font-bold disabled:opacity-40">
                ← Previous
              </button>
              <span className="text-xs text-[#5e6473]">Page {page} of {Math.ceil(total / PAGE_SIZE)}</span>
              <button type="button" disabled={lastRow >= total} onClick={() => setPage((p) => p + 1)} data-testid="customers-next"
                className="min-h-11 rounded-xl border border-[#d6d9e4] bg-white px-4 text-sm font-bold disabled:opacity-40">
                Next →
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      {detail ? (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center sm:p-4" role="dialog" aria-modal="true"
          aria-label="Customer detail" onClick={() => setDetail(null)}>
          <div className="max-h-[92vh] w-full overflow-y-auto rounded-t-3xl bg-white p-5 sm:max-w-3xl sm:rounded-3xl"
            onClick={(e) => e.stopPropagation()} data-testid="customers-detail">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h3 className="truncate text-lg font-extrabold text-[#111319]" data-testid="customers-detail-name">
                  {detail.customer?.name ?? (detailLoading ? "Loading…" : "Customer")}
                </h3>
                {detail.customer ? (
                  <p className="text-xs text-[#5e6473]">
                    {detail.customer.phone ?? "No phone"}{detail.customer.email ? ` · ${detail.customer.email}` : ""}
                    {" · "}
                    {detail.customer.registered ? `Account since ${fmtDay(detail.customer.registeredAt)}` : "Guest (no account)"}
                    {" · "}ID {detail.customer.customerId}
                  </p>
                ) : null}
              </div>
              <button type="button" onClick={() => setDetail(null)} aria-label="Close customer detail" data-testid="customers-detail-close"
                className="h-11 w-11 shrink-0 rounded-full bg-[#f6f7fb] text-lg font-bold text-[#111319]">×</button>
            </div>
            {detailError ? <p className="mt-3 rounded-xl bg-[#fee2e2] px-3 py-2 text-sm text-[#991b1b]">{detailError}</p> : null}

            {detail.customer ? (
              <div className="mt-4 space-y-5">
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <div className="rounded-xl bg-[#f6f7fb] p-3"><div className="text-[11px] text-[#5e6473]">Paid purchases</div><div className="font-extrabold">{detail.customer.verifiedPurchases}</div></div>
                  <div className="rounded-xl bg-[#f6f7fb] p-3"><div className="text-[11px] text-[#5e6473]">Verified value</div><div className="font-extrabold">{formatInr(detail.customer.verifiedValueInr)}</div></div>
                  <div className="rounded-xl bg-[#f6f7fb] p-3"><div className="text-[11px] text-[#5e6473]">Refunded</div><div className="font-extrabold">{detail.customer.refundedPurchases}</div></div>
                  <div className="rounded-xl bg-[#f6f7fb] p-3"><div className="text-[11px] text-[#5e6473]">First seen</div><div className="font-extrabold">{fmtDay(detail.customer.firstSeenAt)}</div></div>
                </div>
                {detail.customer.consent?.length ? (
                  <p className="text-xs text-[#5e6473]">
                    Consent: {detail.customer.consent.map((c: Json) => `${c.channel} ${c.purpose.toLowerCase()} — ${c.status.toLowerCase()}`).join("; ")}
                  </p>
                ) : null}

                <div>
                  <h4 className="mb-2 text-sm font-extrabold text-[#111319]">Purchases</h4>
                  <ul className="space-y-2" data-testid="customers-detail-purchases">
                    {detail.purchases.map((p: Json) => (
                      <li key={p.purchaseId} className="rounded-2xl border border-[#e4e6f0] p-3">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="font-bold text-[#111319]">{KIND_LABEL[p.kind]}: {p.productTitle}</div>
                            <div className="text-xs text-[#5e6473]">Ref {p.reference} · {fmtDate(p.createdAt)}{p.quantity ? ` · qty ${p.quantity}` : ""}</div>
                          </div>
                          <div className="text-right">
                            <div className="font-extrabold">{p.amountInr === null ? "Amount not recorded" : formatInr(p.amountInr)}</div>
                            <StateChip state={p.paymentState} />
                          </div>
                        </div>
                        <dl className="mt-2 grid grid-cols-1 gap-x-4 gap-y-1 text-xs text-[#5e6473] sm:grid-cols-2">
                          <div>Status: <span className="font-semibold text-[#111319]">{p.rawStatus}</span></div>
                          {"paymentRef" in p ? <div>UTR / reference: <span className="font-semibold text-[#111319]">{p.paymentRef ?? "—"}</span></div> : null}
                          {p.paymentSubmittedAt ? <div>UTR submitted {fmtDate(p.paymentSubmittedAt)}</div> : null}
                          {p.paymentVerifiedAt ? <div>{p.paymentState === "REJECTED" ? "Rejected" : "Verified"} {fmtDate(p.paymentVerifiedAt)}</div> : null}
                          {p.tickets.length ? (
                            <div>Check-in: {p.tickets.filter((t: Json) => t.checkedInAt).length}/{p.tickets.length} tickets</div>
                          ) : null}
                          {p.boardedAt ? <div>Boarded {fmtDate(p.boardedAt)}</div> : null}
                          {p.cancellation ? <div>Cancelled {fmtDate(p.cancellation.at)}{p.cancellation.reason ? ` — ${p.cancellation.reason}` : ""}</div> : null}
                          {p.refunds.map((r: Json, i: number) => (
                            <div key={i}>Refund {formatInr(r.amountInr)} — {r.status.toLowerCase()} ({r.reason})</div>
                          ))}
                          {p.attribution ? (
                            <div>
                              Attribution: {[p.attribution.promoterName, p.attribution.referralCode, p.attribution.utmSource].filter(Boolean).join(" · ") || "campaign"}
                            </div>
                          ) : null}
                        </dl>
                      </li>
                    ))}
                  </ul>
                  {detail.purchasesTruncated ? <p className="mt-2 text-xs text-[#5e6473]">Showing the latest 200 purchases. Use the purchases export for the full history.</p> : null}
                </div>

                <div>
                  <h4 className="mb-2 text-sm font-extrabold text-[#111319]">Activity timeline</h4>
                  <ol className="space-y-1.5 border-l-2 border-[#efeafe] pl-3" data-testid="customers-detail-timeline">
                    {detail.timeline.map((e: Json, i: number) => (
                      <li key={i} className="text-xs">
                        <span className="font-semibold text-[#111319]">{e.label}</span>
                        <span className="text-[#5e6473]"> · {fmtDate(e.at)}{e.reference ? ` · ${e.reference}` : ""}</span>
                      </li>
                    ))}
                  </ol>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </section>
  );
}
