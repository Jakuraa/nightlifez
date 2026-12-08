"use client";

import { useEffect, useState } from "react";
import { formatInr } from "@nightlifez/shared";

type Row = {
  organizationName: string;
  name: string;
  handle: string | null;
  code: string;
  status: string;
  kpis: { clicks: number | null; verifiedSales: number; ticketsSold: number; grossAttributedInr: number; commission: { payable: number; paid: number } };
  paidThisFyInr: number;
  tdsWarning: string | null;
  openFlags: number;
};
type Flag = { id: string; creatorName: string; kind: string; status: string; createdAt: string; bookingRef: string | null };

/** Super admin: read-only cross-organisation creator table and flags (pre-R4 minimal view). */
export function AdminCreatorsTable() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [flags, setFlags] = useState<Flag[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      const res = await fetch("/api/admin/creators", { cache: "no-store" });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json?.error ?? "Could not load creators");
        return;
      }
      setRows(json.creators ?? []);
      setFlags(json.flags ?? []);
    })();
  }, []);

  if (error) return <p role="alert" className="rounded-2xl bg-white p-5 text-sm font-bold text-[#b91c1c]">{error}</p>;
  if (!rows) return <p className="rounded-2xl bg-white p-5 text-sm text-[#5e6473]">Loading creators…</p>;
  const open = flags.filter((f) => f.status === "OPEN");
  return (
    <section className="space-y-4" aria-label="Creators across organisations">
      <div className="rounded-2xl border border-[#e4e6f0] bg-white p-5">
        <h2 className="text-base font-extrabold text-[#111319]">Creators across organisations ({rows.length}) · read-only</h2>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[760px] text-left text-xs">
            <thead className="text-[#5e6473]">
              <tr>
                <th className="py-2">Organisation</th>
                <th>Creator</th>
                <th>Code</th>
                <th>Status</th>
                <th>Clicks</th>
                <th>Verified sales</th>
                <th>Tickets</th>
                <th>Gross</th>
                <th>Payable</th>
                <th>Paid (FY)</th>
                <th>Open flags</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={11} className="py-3 text-[#5e6473]">No creators yet.</td>
                </tr>
              ) : null}
              {rows.map((r, i) => (
                <tr key={i} className="border-t border-[#eef0f6]">
                  <td className="py-2">{r.organizationName}</td>
                  <td>{r.name}{r.handle ? ` @${r.handle}` : ""}</td>
                  <td>{r.code}</td>
                  <td>{r.status === "ACTIVE" ? "Active" : "Suspended"}</td>
                  <td>{r.kpis.clicks === null ? "—" : r.kpis.clicks}</td>
                  <td>{r.kpis.verifiedSales}</td>
                  <td>{r.kpis.ticketsSold}</td>
                  <td>{formatInr(r.kpis.grossAttributedInr)}</td>
                  <td>{formatInr(r.kpis.commission.payable)}</td>
                  <td>{formatInr(r.paidThisFyInr)}{r.tdsWarning ? " · TDS check" : ""}</td>
                  <td className={r.openFlags ? "font-bold text-[#b91c1c]" : ""}>{r.openFlags}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <div className="rounded-2xl border border-[#e4e6f0] bg-white p-5">
        <h2 className="text-base font-extrabold text-[#111319]">Open creator flags ({open.length})</h2>
        <ul className="mt-2 space-y-1 text-xs">
          {open.length === 0 ? <li className="text-[#5e6473]">No open flags.</li> : null}
          {open.map((f) => (
            <li key={f.id}>
              {f.kind} · {f.creatorName}{f.bookingRef ? ` · ${f.bookingRef}` : ""} · {new Date(f.createdAt).toLocaleDateString("en-IN")}
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
