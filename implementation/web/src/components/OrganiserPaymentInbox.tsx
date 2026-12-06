"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  formatExactInr,
  type DirectUpiPaymentStatus,
  type PaymentClaimKind,
  type PaymentInboxItem,
  type PaymentInboxPage
} from "@nightlifez/shared";

/**
 * Unified Direct UPI reconciliation inbox: event tickets, Exclusive Access passes
 * and trip advances for one organisation.
 *
 * Every approval is individual and confirmed: the organiser must tick that they
 * saw the exact credit in their own bank account. There is deliberately no bulk
 * approve, because each claim needs its own bank-credit check.
 */

const KIND_LABEL: Record<PaymentClaimKind, string> = {
  EVENT_TICKET: "Event tickets",
  EXCLUSIVE_ACCESS: "Exclusive Access",
  TRIP_ADVANCE: "Trip advance"
};

const STATUS_LABEL: Record<DirectUpiPaymentStatus, string> = {
  PENDING_PAYMENT: "Awaiting buyer payment",
  AWAITING_ORGANISER_VERIFICATION: "Needs your verification",
  CONFIRMED: "Verified",
  REJECTED: "Rejected",
  EXPIRED: "Expired",
  CANCELLED: "Cancelled"
};

const STATUS_CLASS: Record<DirectUpiPaymentStatus, string> = {
  PENDING_PAYMENT: "bg-slate-100 text-slate-700",
  AWAITING_ORGANISER_VERIFICATION: "bg-amber-100 text-amber-900",
  CONFIRMED: "bg-emerald-100 text-emerald-800",
  REJECTED: "bg-red-100 text-red-800",
  EXPIRED: "bg-slate-100 text-slate-500",
  CANCELLED: "bg-slate-100 text-slate-500"
};

type SortKey = "submitted_desc" | "submitted_asc" | "amount_desc" | "amount_asc";

function fmtTime(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit"
  });
}

/** `yyyy-mm-dd` from a date input -> ISO bound in the organiser's local timezone. */
function dayBound(day: string, end: boolean): string | undefined {
  if (!day) return undefined;
  const d = new Date(`${day}T${end ? "23:59:59.999" : "00:00:00.000"}`);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

export function OrganiserPaymentInbox({
  organizationId,
  onDecision
}: {
  organizationId: string;
  onDecision?: (message: string) => void | Promise<void>;
}) {
  const [status, setStatus] = useState<DirectUpiPaymentStatus | "">("AWAITING_ORGANISER_VERIFICATION");
  const [kind, setKind] = useState<PaymentClaimKind | "">("");
  const [productKey, setProductKey] = useState("");
  const [qInput, setQInput] = useState("");
  const [q, setQ] = useState("");
  const [fromDay, setFromDay] = useState("");
  const [toDay, setToDay] = useState("");
  const [duplicatesOnly, setDuplicatesOnly] = useState(false);
  const [sort, setSort] = useState<SortKey>("submitted_desc");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [data, setData] = useState<PaymentInboxPage | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<PaymentInboxItem | null>(null);
  const requestSeq = useRef(0);

  // Debounce free-text search so typing a UTR doesn't fire a query per keystroke.
  useEffect(() => {
    const id = setTimeout(() => {
      setQ(qInput.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(id);
  }, [qInput]);

  const query = useMemo(() => {
    const sp = new URLSearchParams({ organizationId, sort, page: String(page), pageSize: String(pageSize) });
    if (status) sp.set("status", status);
    if (kind) sp.set("kind", kind);
    if (productKey) {
      // Keys are `${kind}|${productId}` so an event, a plan and a trip can never collide.
      const [productKind, productId] = productKey.split("|");
      if (productId) sp.set("productId", productId);
      if (!kind && productKind) sp.set("kind", productKind);
    }
    if (q) sp.set("q", q);
    const from = dayBound(fromDay, false);
    const to = dayBound(toDay, true);
    if (from) sp.set("from", from);
    if (to) sp.set("to", to);
    if (duplicatesOnly) sp.set("duplicatesOnly", "1");
    return sp.toString();
  }, [organizationId, status, kind, productKey, q, fromDay, toDay, duplicatesOnly, sort, page, pageSize]);

  const load = useCallback(async () => {
    const seq = ++requestSeq.current;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/organiser/payment-inbox?${query}`, { cache: "no-store" });
      const json = await res.json().catch(() => ({}));
      if (seq !== requestSeq.current) return;
      if (!res.ok) throw new Error(json?.error ?? "Could not load the payment inbox.");
      setData(json as PaymentInboxPage);
    } catch (err) {
      if (seq === requestSeq.current) setError(err instanceof Error ? err.message : "Could not load the payment inbox.");
    } finally {
      if (seq === requestSeq.current) setLoading(false);
    }
  }, [query]);

  useEffect(() => {
    void load();
  }, [load]);

  const resetPage = <T,>(setter: (v: T) => void) => (v: T) => {
    setter(v);
    setPage(1);
  };

  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const summary = data?.summary;

  async function handleDecided(message: string) {
    setSelected(null);
    await load();
    await onDecision?.(message);
  }

  return (
    <section className="space-y-4" data-testid="payment-inbox">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-extrabold text-[#111319]">Direct UPI payment inbox</h2>
          <p className="max-w-2xl text-xs text-[#5e6473]">
            Buyers pay your UPI ID directly. Before you approve, open your bank or UPI app and find the credit with the
            same UTR and the exact amount. Approving issues tickets, activates passes and confirms trip seats.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          className="rounded-xl border border-[#e4e6f0] bg-white px-3 py-1.5 text-xs font-bold text-[#111319]"
          data-testid="inbox-refresh"
        >
          {loading ? "Refreshing…" : "Refresh"}
        </button>
      </header>

      {summary ? (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" data-testid="inbox-summary">
          <button
            type="button"
            onClick={() => resetPage(setStatus)("AWAITING_ORGANISER_VERIFICATION")}
            className="rounded-2xl border border-amber-200 bg-amber-50 p-3 text-left"
          >
            <p className="text-[11px] font-bold uppercase text-amber-900">Needs verification</p>
            <p className="text-xl font-extrabold text-amber-950" data-testid="inbox-awaiting-count">
              {summary.awaitingCount}
            </p>
            <p className="text-[11px] text-amber-900">{formatExactInr(summary.awaitingAmountInr)} to check</p>
          </button>
          <button
            type="button"
            onClick={() => resetPage(setStatus)("PENDING_PAYMENT")}
            className="rounded-2xl border border-[#e4e6f0] bg-white p-3 text-left"
          >
            <p className="text-[11px] font-bold uppercase text-[#5e6473]">No UTR yet</p>
            <p className="text-xl font-extrabold text-[#111319]">{summary.pendingPaymentCount}</p>
            <p className="text-[11px] text-[#5e6473]">Unmatched: no buyer claim</p>
          </button>
          <button
            type="button"
            onClick={() => resetPage(setStatus)("CONFIRMED")}
            className="rounded-2xl border border-emerald-200 bg-emerald-50 p-3 text-left"
          >
            <p className="text-[11px] font-bold uppercase text-emerald-900">Verified</p>
            <p className="text-xl font-extrabold text-emerald-950">{summary.confirmedCount}</p>
            <p className="text-[11px] text-emerald-900">{summary.rejectedCount} rejected</p>
          </button>
          <button
            type="button"
            onClick={() => {
              setDuplicatesOnly(true);
              setStatus("");
              setPage(1);
            }}
            className={`rounded-2xl border p-3 text-left ${summary.duplicateUtrCount > 0 ? "border-red-300 bg-red-50" : "border-[#e4e6f0] bg-white"}`}
            data-testid="inbox-dup-card"
          >
            <p className="text-[11px] font-bold uppercase text-red-900">Duplicate UTRs</p>
            <p className="text-xl font-extrabold text-red-950">{summary.duplicateUtrCount}</p>
            <p className="text-[11px] text-red-900">Same UTR on more than one claim</p>
          </button>
        </div>
      ) : null}

      <div className="grid gap-2 rounded-2xl border border-[#e4e6f0] bg-white p-3 sm:grid-cols-2 lg:grid-cols-4" role="search">
        <label className="text-[11px] font-bold text-[#5e6473] sm:col-span-2">
          Search UTR, booking reference, buyer name, email or phone
          <input
            type="search"
            value={qInput}
            onChange={(e) => setQInput(e.target.value)}
            placeholder="e.g. 412983746512 or NLZ-…"
            className="mt-1 w-full rounded-xl border border-[#e4e6f0] px-3 py-2 font-mono text-sm text-[#111319]"
            data-testid="inbox-search"
          />
        </label>
        <label className="text-[11px] font-bold text-[#5e6473]">
          Status
          <select
            value={status}
            onChange={(e) => resetPage(setStatus)(e.target.value as DirectUpiPaymentStatus | "")}
            className="mt-1 w-full rounded-xl border border-[#e4e6f0] bg-white px-3 py-2 text-sm text-[#111319]"
            data-testid="inbox-status-filter"
          >
            <option value="">All statuses</option>
            {(Object.keys(STATUS_LABEL) as DirectUpiPaymentStatus[]).map((s) => (
              <option key={s} value={s}>
                {STATUS_LABEL[s]}
              </option>
            ))}
          </select>
        </label>
        <label className="text-[11px] font-bold text-[#5e6473]">
          Type
          <select
            value={kind}
            onChange={(e) => {
              setKind(e.target.value as PaymentClaimKind | "");
              setProductKey("");
              setPage(1);
            }}
            className="mt-1 w-full rounded-xl border border-[#e4e6f0] bg-white px-3 py-2 text-sm text-[#111319]"
            data-testid="inbox-kind-filter"
          >
            <option value="">Events, passes & trips</option>
            {(Object.keys(KIND_LABEL) as PaymentClaimKind[]).map((k) => (
              <option key={k} value={k}>
                {KIND_LABEL[k]}
              </option>
            ))}
          </select>
        </label>
        <label className="text-[11px] font-bold text-[#5e6473] sm:col-span-2">
          Event / pass / trip
          <select
            value={productKey}
            onChange={(e) => resetPage(setProductKey)(e.target.value)}
            className="mt-1 w-full rounded-xl border border-[#e4e6f0] bg-white px-3 py-2 text-sm text-[#111319]"
            data-testid="inbox-product-filter"
          >
            <option value="">All</option>
            {(data?.products ?? [])
              .filter((p) => !kind || p.kind === kind)
              .map((p) => (
                <option key={`${p.kind}|${p.productId}`} value={`${p.kind}|${p.productId}`}>
                  {p.productTitle} · {KIND_LABEL[p.kind]} ({p.count})
                </option>
              ))}
          </select>
        </label>
        <label className="text-[11px] font-bold text-[#5e6473]">
          Submitted from
          <input
            type="date"
            value={fromDay}
            onChange={(e) => resetPage(setFromDay)(e.target.value)}
            className="mt-1 w-full rounded-xl border border-[#e4e6f0] px-3 py-2 text-sm"
          />
        </label>
        <label className="text-[11px] font-bold text-[#5e6473]">
          Submitted to
          <input
            type="date"
            value={toDay}
            onChange={(e) => resetPage(setToDay)(e.target.value)}
            className="mt-1 w-full rounded-xl border border-[#e4e6f0] px-3 py-2 text-sm"
          />
        </label>
        <label className="text-[11px] font-bold text-[#5e6473]">
          Sort
          <select
            value={sort}
            onChange={(e) => resetPage(setSort)(e.target.value as SortKey)}
            className="mt-1 w-full rounded-xl border border-[#e4e6f0] bg-white px-3 py-2 text-sm text-[#111319]"
            data-testid="inbox-sort"
          >
            <option value="submitted_desc">Newest submission first</option>
            <option value="submitted_asc">Oldest submission first</option>
            <option value="amount_desc">Highest amount first</option>
            <option value="amount_asc">Lowest amount first</option>
          </select>
        </label>
        <label className="flex items-center gap-2 self-end pb-2 text-xs font-bold text-[#111319]">
          <input
            type="checkbox"
            checked={duplicatesOnly}
            onChange={(e) => resetPage(setDuplicatesOnly)(e.target.checked)}
            data-testid="inbox-dup-only"
          />
          Duplicate UTRs only
        </label>
      </div>

      {error ? (
        <p className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-800" role="alert">
          {error}
        </p>
      ) : null}

      {/* `relative` keeps absolutely positioned descendants (sr-only labels) inside the
          horizontal scroll container instead of widening the whole page on phones. */}
      <div className="relative overflow-x-auto rounded-2xl border border-[#e4e6f0] bg-white">
        <table className="min-w-full text-left text-xs" data-testid="inbox-table">
          <thead className="bg-[#f6f7fb] text-[11px] uppercase tracking-wide text-[#5e6473]">
            <tr>
              <th className="px-3 py-2">Submitted</th>
              <th className="px-3 py-2">Buyer</th>
              <th className="px-3 py-2">Paid from (UPI name)</th>
              <th className="px-3 py-2">Reference</th>
              <th className="px-3 py-2">For</th>
              <th className="px-3 py-2 text-right">Exact amount</th>
              <th className="px-3 py-2">UTR</th>
              <th className="px-3 py-2">Status</th>
              <th className="px-3 py-2">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#eef0f6]">
            {data && data.items.length === 0 ? (
              <tr>
                <td colSpan={9} className="px-3 py-8 text-center text-[#5e6473]" data-testid="inbox-empty">
                  {status === "AWAITING_ORGANISER_VERIFICATION" && !q
                    ? "No payments waiting for verification. New UTR submissions appear here."
                    : "No payments match these filters."}
                </td>
              </tr>
            ) : null}
            {(data?.items ?? []).map((it) => (
              <tr
                key={`${it.kind}:${it.id}`}
                className={it.duplicateUtrCount > 0 ? "bg-red-50/60" : undefined}
                data-testid="inbox-row"
                data-ref={it.referenceCode}
              >
                <td className="whitespace-nowrap px-3 py-2 text-[#5e6473]">{fmtTime(it.submittedAt ?? it.createdAt)}</td>
                <td className="px-3 py-2">
                  <p className="font-bold text-[#111319]">{it.buyerName}</p>
                  <p className="text-[11px] text-[#5e6473]">{it.buyerPhone ?? it.buyerEmail ?? ""}</p>
                </td>
                <td className="px-3 py-2 font-semibold text-[#111319]" data-testid="inbox-payer-name">
                  {it.payerName ?? <span className="text-[#9aa0ad]">—</span>}
                </td>
                <td className="whitespace-nowrap px-3 py-2 font-mono font-bold">{it.referenceCode}</td>
                <td className="px-3 py-2">
                  <p className="font-semibold text-[#111319]">{it.productTitle}</p>
                  <p className="text-[11px] text-[#5e6473]">{KIND_LABEL[it.kind]}</p>
                </td>
                <td className="whitespace-nowrap px-3 py-2 text-right font-mono text-sm font-extrabold">
                  {formatExactInr(it.amountInr)}
                </td>
                <td className="px-3 py-2 font-mono">
                  {it.utr ?? <span className="text-[#9aa0ad]">none</span>}
                  {it.duplicateUtrCount > 0 ? (
                    <p className="mt-0.5 font-sans text-[10px] font-bold text-red-700" data-testid="inbox-dup-warning">
                      ⚠ Also on {it.duplicateUtrCount} other claim{it.duplicateUtrCount > 1 ? "s" : ""}
                    </p>
                  ) : null}
                </td>
                <td className="px-3 py-2">
                  <span className={`inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-bold ${STATUS_CLASS[it.status]}`}>
                    {STATUS_LABEL[it.status]}
                  </span>
                </td>
                <td className="whitespace-nowrap px-3 py-2 text-right">
                  <button
                    type="button"
                    onClick={() => setSelected(it)}
                    className={`rounded-lg px-3 py-1.5 text-[11px] font-bold ${
                      it.status === "AWAITING_ORGANISER_VERIFICATION" || it.status === "PENDING_PAYMENT"
                        ? "bg-[#111319] text-white"
                        : "border border-[#e4e6f0] bg-white text-[#111319]"
                    }`}
                    data-testid="inbox-open"
                  >
                    {it.status === "AWAITING_ORGANISER_VERIFICATION" ? "Review" : "Details"}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <nav className="flex flex-wrap items-center justify-between gap-2 text-xs" aria-label="Payment inbox pages">
        <span className="text-[#5e6473]" data-testid="inbox-total">
          {data ? `${data.total} payment${data.total === 1 ? "" : "s"} · page ${data.page} of ${totalPages}` : "Loading…"}
        </span>
        <div className="flex items-center gap-2">
          <select
            value={pageSize}
            onChange={(e) => resetPage(setPageSize)(Number(e.target.value))}
            className="rounded-lg border border-[#e4e6f0] bg-white px-2 py-1"
            aria-label="Rows per page"
          >
            {[25, 50, 100].map((n) => (
              <option key={n} value={n}>
                {n} / page
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            className="rounded-lg border border-[#e4e6f0] bg-white px-3 py-1 font-bold disabled:opacity-40"
          >
            Previous
          </button>
          <button
            type="button"
            disabled={page >= totalPages}
            onClick={() => setPage((p) => p + 1)}
            className="rounded-lg border border-[#e4e6f0] bg-white px-3 py-1 font-bold disabled:opacity-40"
            data-testid="inbox-next"
          >
            Next
          </button>
        </div>
      </nav>

      {selected ? (
        <PaymentDecisionDialog item={selected} onClose={() => setSelected(null)} onDecided={handleDecided} />
      ) : null}
    </section>
  );
}

function PaymentDecisionDialog({
  item,
  onClose,
  onDecided
}: {
  item: PaymentInboxItem;
  onClose: () => void;
  onDecided: (message: string) => Promise<void>;
}) {
  const [mode, setMode] = useState<"review" | "reject">("review");
  const [bankConfirmed, setBankConfirmed] = useState(false);
  const [organiserUtr, setOrganiserUtr] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const decidable = item.status === "AWAITING_ORGANISER_VERIFICATION" || item.status === "PENDING_PAYMENT";

  useEffect(() => {
    dialogRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  async function send(body: Record<string, unknown>, success: string) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/organiser/payment-inbox/decision", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: item.kind, id: item.id, ...body })
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.error ?? "Could not record the decision.");
      const outcome = String(json?.outcome ?? "");
      await onDecided(
        outcome.startsWith("ALREADY_") ? `${item.referenceCode} was already decided; no change made.` : success
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not record the decision.");
    } finally {
      setBusy(false);
    }
  }

  function approve() {
    if (!bankConfirmed) {
      setError("Tick the confirmation once you have seen this exact credit in your bank account.");
      return;
    }
    void send(
      {
        decision: "APPROVE",
        bankCreditConfirmed: true,
        expectedAmountInr: item.amountInr,
        expectedReferenceCode: item.referenceCode,
        ...(item.utr ? { expectedUtr: item.utr } : organiserUtr.trim() ? { organiserUtr: organiserUtr.trim() } : {})
      },
      `Verified ${formatExactInr(item.amountInr)} for ${item.referenceCode}. ${
        item.kind === "EVENT_TICKET" ? "Tickets issued." : item.kind === "EXCLUSIVE_ACCESS" ? "Pass activated." : "Seat confirmed."
      }`
    );
  }

  function reject() {
    if (reason.trim().length < 3) {
      setError("Give the buyer a reason (at least 3 characters).");
      return;
    }
    void send(
      { decision: "REJECT", reason: reason.trim(), expectedReferenceCode: item.referenceCode },
      `Rejected payment claim ${item.referenceCode}.`
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-4" role="presentation">
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="payment-dialog-title"
        className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-3xl bg-white p-5 shadow-xl outline-none sm:rounded-3xl"
        data-testid="payment-dialog"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-[11px] font-bold uppercase text-[#5e6473]">{KIND_LABEL[item.kind]}</p>
            <h3 id="payment-dialog-title" className="text-lg font-extrabold text-[#111319]">
              {item.referenceCode}
            </h3>
          </div>
          <button type="button" onClick={onClose} disabled={busy} className="text-xs font-bold text-[#5e6473]">
            Close
          </button>
        </div>

        <dl className="mt-3 grid grid-cols-3 gap-x-3 gap-y-1.5 rounded-2xl bg-[#f6f7fb] p-3 text-xs">
          <dt className="text-[#5e6473]">Buyer</dt>
          <dd className="col-span-2 font-bold">{item.buyerName}</dd>
          <dt className="text-[#5e6473]">Paid from</dt>
          <dd className="col-span-2 font-bold" data-testid="dialog-payer-name">
            {item.payerName ?? "Not given"}
          </dd>
          <dt className="text-[#5e6473]">Contact</dt>
          <dd className="col-span-2">{[item.buyerPhone, item.buyerEmail].filter(Boolean).join(" · ") || "—"}</dd>
          <dt className="text-[#5e6473]">For</dt>
          <dd className="col-span-2">{item.productTitle}</dd>
          <dt className="text-[#5e6473]">Exact amount</dt>
          <dd className="col-span-2 font-mono text-base font-extrabold" data-testid="dialog-amount">
            {formatExactInr(item.amountInr)}
          </dd>
          <dt className="text-[#5e6473]">UTR</dt>
          <dd className="col-span-2 font-mono font-bold" data-testid="dialog-utr">
            {item.utr ?? "Not given (optional)"}
          </dd>
          <dt className="text-[#5e6473]">Submitted</dt>
          <dd className="col-span-2">{fmtTime(item.submittedAt)}</dd>
          <dt className="text-[#5e6473]">Status</dt>
          <dd className="col-span-2">
            {STATUS_LABEL[item.status]} <span className="text-[10px] text-[#9aa0ad]">({item.nativeStatus})</span>
          </dd>
          {item.verifiedAt ? (
            <>
              <dt className="text-[#5e6473]">Decided</dt>
              <dd className="col-span-2">
                {fmtTime(item.verifiedAt)}
                {item.verifiedBy ? ` by ${item.verifiedBy}` : ""}
              </dd>
            </>
          ) : null}
          {item.rejectionReason ? (
            <>
              <dt className="text-[#5e6473]">Reason</dt>
              <dd className="col-span-2">{item.rejectionReason}</dd>
            </>
          ) : null}
        </dl>

        {item.duplicateUtrCount > 0 ? (
          <p className="mt-3 rounded-xl border border-red-300 bg-red-50 px-3 py-2 text-xs font-semibold text-red-800" role="alert">
            ⚠ This UTR also appears on {item.duplicateUtrCount} other claim{item.duplicateUtrCount > 1 ? "s" : ""} in your
            organisation. One bank credit can only pay for one booking. Search the UTR to compare before approving.
          </p>
        ) : null}

        {decidable && mode === "review" ? (
          <div className="mt-4 space-y-3">
            <div className="rounded-2xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950">
              <p className="font-extrabold">Before you approve</p>
              <ol className="mt-1 list-decimal space-y-0.5 pl-4">
                <li>Open your bank or UPI app (not an SMS or a screenshot from the buyer).</li>
                <li>
                  Find a credit of exactly <strong>{formatExactInr(item.amountInr)}</strong> around{" "}
                  <strong>{fmtTime(item.submittedAt ?? item.createdAt)}</strong>
                  {item.payerName ? (
                    <>
                      {" "}from <strong>{item.payerName}</strong>
                    </>
                  ) : null}
                  {item.utr ? (
                    <>
                      {" "}with UTR <strong className="font-mono">{item.utr}</strong>
                    </>
                  ) : null}
                  .
                </li>
                <li>Approve only if the money has actually reached your account.</li>
              </ol>
              <p className="mt-2 font-semibold" data-testid="dialog-utr-search-hint">
                Check your bank SMS or PhonePe Business → Transactions for this amount and time.
              </p>
            </div>
            {!item.utr ? (
              <label className="block text-xs font-bold text-[#111319]">
                UTR / Transaction Reference (optional)
                <input
                  type="text"
                  value={organiserUtr}
                  onChange={(e) => setOrganiserUtr(e.target.value)}
                  maxLength={64}
                  className="mt-1 w-full rounded-xl border border-[#e4e6f0] px-3 py-2 font-mono text-sm"
                  data-testid="dialog-organiser-utr"
                />
              </label>
            ) : null}
            <label className="flex items-start gap-2 rounded-xl border border-[#e4e6f0] p-3 text-xs font-semibold text-[#111319]">
              <input
                type="checkbox"
                checked={bankConfirmed}
                onChange={(e) => setBankConfirmed(e.target.checked)}
                className="mt-0.5"
                data-testid="dialog-bank-confirm"
              />
              <span>
                I have checked my bank account and {formatExactInr(item.amountInr)} from this payment has been credited.
              </span>
            </label>
            {error ? (
              <p className="text-xs font-semibold text-red-700" role="alert" data-testid="dialog-error">
                {error}
              </p>
            ) : null}
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={approve}
                disabled={busy || !bankConfirmed}
                className="flex-1 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-extrabold text-white hover:bg-emerald-700 disabled:opacity-50"
                data-testid="dialog-approve"
              >
                {busy ? "Confirming…" : `Confirm · ${formatExactInr(item.amountInr)}`}
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode("reject");
                  setError(null);
                }}
                disabled={busy}
                className="rounded-xl border border-red-300 bg-white px-4 py-2.5 text-sm font-bold text-red-700"
                data-testid="dialog-reject-start"
              >
                Reject
              </button>
            </div>
          </div>
        ) : null}

        {decidable && mode === "reject" ? (
          <div className="mt-4 space-y-3">
            <label className="block text-xs font-bold text-[#111319]">
              Reason shown to the buyer
              <textarea
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                rows={3}
                maxLength={400}
                placeholder="e.g. No credit with this UTR found in my account."
                className="mt-1 w-full rounded-xl border border-[#e4e6f0] px-3 py-2 text-sm"
                data-testid="dialog-reject-reason"
              />
            </label>
            {error ? (
              <p className="text-xs font-semibold text-red-700" role="alert" data-testid="dialog-error">
                {error}
              </p>
            ) : null}
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={reject}
                disabled={busy}
                className="flex-1 rounded-xl bg-red-600 px-4 py-2.5 text-sm font-extrabold text-white disabled:opacity-50"
                data-testid="dialog-reject-confirm"
              >
                {busy ? "Rejecting…" : "Reject payment claim"}
              </button>
              <button
                type="button"
                onClick={() => setMode("review")}
                disabled={busy}
                className="rounded-xl border border-[#e4e6f0] bg-white px-4 py-2.5 text-sm font-bold"
              >
                Back
              </button>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
