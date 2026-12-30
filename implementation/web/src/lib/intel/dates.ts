/**
 * Tax days in India, checked on 28 December 2026 (GST calendar 2026-27; Income-tax Act 2025, tax year 2026-27).
 * The government sometimes moves a day, and what applies depends on the business. So this reminds, a tax adviser decides.
 */
export type Gst = "" | "none" | "month" | "quarter";
export interface TaxPlan { gst: Gst; tds: boolean; company: boolean; /** sells tickets for other organisers */ platform: boolean }
export interface Due { day: string; name: string; what: string }
const iso = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10), MON = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** Every tax day from `from`, for the next `days` days. */
export function dues(p: TaxPlan, from: string, days: number): Due[] {
  const out: Due[] = [], end = new Date(Date.parse(from) + days * 864e5).toISOString().slice(0, 10), y0 = Number(from.slice(0, 4)), m0 = Number(from.slice(5, 7)) - 1;
  for (let i = 0; i <= Math.ceil(days / 28) + 1; i++) {
    const m = (m0 + i) % 12, y = y0 + Math.floor((m0 + i) / 12), before = MON[(m + 11) % 12]!, add = (d: number, name: string, what: string) => out.push({ day: iso(y, m, d), name, what }), q = m % 3 === 0; // January, April, July, October follow a quarter
    if (p.gst === "month") { add(11, "GSTR-1", `Sales of ${before}`); add(20, "GSTR-3B", `GST return and payment for ${before}`); }
    if (p.gst === "quarter") { if (q) { add(13, "GSTR-1, quarter", `Sales until ${before}`); add(22, "GSTR-3B, quarter", `GST return until ${before}. In some northern and eastern states it is the 24th`); } else add(25, "GST payment (PMT-06)", `GST for ${before}`); }
    if (p.platform && p.gst && p.gst !== "none") add(10, "GSTR-8", `Tax collected from organisers' sales in ${before} (TCS)`);
    if ((p.gst === "month" || p.gst === "quarter") && m === 11) add(31, "GSTR-9", "Yearly GST return, for bigger turnovers");
    if (p.tds) { add(m === 3 ? 30 : 7, "TDS payment", `Tax you kept back in ${before}`); if (m === 6 || m === 9 || m === 0) add(31, "TDS return", "For the last three months"); if (m === 4) add(31, "TDS return", "For January to March"); }
    if (m === 5) add(15, "Advance tax", "15% of this year's income tax"); if (m === 8) add(15, "Advance tax", "45% of this year's income tax, all together"); if (m === 11) add(15, "Advance tax", "75% of this year's income tax, all together"); if (m === 2) add(15, "Advance tax", "100% of this year's income tax");
    if (m === 7 && !p.company) add(31, "Income tax return", "For a business without a tax audit"); if (m === 8) add(30, "Tax audit report", "Only if your accounts must be audited"); if (m === 9) add(31, "Income tax return", p.company ? "For your company" : "Only if your accounts must be audited");
  }
  return out.filter((d) => d.day >= from && d.day <= end).sort((a, b) => a.day.localeCompare(b.day) || a.name.localeCompare(b.name));
}
