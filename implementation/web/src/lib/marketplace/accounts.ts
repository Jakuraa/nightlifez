import crypto from "node:crypto";
import { recordAuditLog } from "../authStore.ts";
import { HOUSE_ORG_ID } from "./config.ts";
import { feeSplit } from "./fee.ts";
import { db, type Actor } from "./organisers.ts";

/**
 * The accounts of every organiser and of NIGHTLIFEZ. Nothing here is typed twice: sales, refunds, ads and settlements are
 * read from the same rows that move the money, so both sides always see the same numbers.
 * Only an organiser's own costs and other income (hall, DJ, door cash) are typed by hand.
 */
export const COSTS = ["Venue", "Artist or DJ", "Staff", "Food and drinks", "Sound and light", "Marketing", "Travel", "Tax and licence", "Other"] as const;
export const INCOMES = ["Tickets sold at the door", "Sponsor", "Stalls", "Food and drinks", "Other"] as const;
export const DRAWS = ["Commission", "GST paid", "Meta top-up"] as const;
const IST = (c: string) => `(${c} AT TIME ZONE 'Asia/Kolkata')`;
const isDay = (s: unknown): s is string => typeof s === "string" && /^20\d\d-\d\d-\d\d$/.test(s) && !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s;
const today = () => new Date(Date.now() + 330 * 6e4).toISOString().slice(0, 10);
/** From and to are days in India, both included. Without them: this month. */
export function asRange(from: string | null, to: string | null): { from: string; to: string } {
  const t = today(), a = isDay(from) ? from : `${t.slice(0, 8)}01`, b = isDay(to) ? to : t;
  return a <= b ? { from: a, to: b } : { from: b, to: a };
}

/** Every rupee that changes what NIGHTLIFEZ owes one organiser. Plus is for him, minus went to him or back to a buyer. */
const MOVES = `
  SELECT o.paid_at AS at, 'SALE' AS kind, o.event_id, o.event_name AS what, o.tickets_inr AS amount, o.qty, o.code AS ref FROM market_orders o
    WHERE o.organization_id = $1 AND o.kind = 'TICKET' AND NOT o.is_test AND o.refund_state <> 'VOID' AND (o.tickets_inr > 0 OR o.total_inr = 0)
  UNION ALL SELECT COALESCE(o.refund_due_at, o.refunded_at, o.paid_at), 'REFUND', o.event_id, o.event_name, -o.tickets_inr, -o.qty, o.code FROM market_orders o
    WHERE o.organization_id = $1 AND o.kind = 'TICKET' AND NOT o.is_test AND o.refund_state IN ('DUE','REFUNDED')
  UNION ALL SELECT a.created_at, CASE WHEN a.amount_inr < 0 THEN 'AD' ELSE 'BACK' END, NULL, a.reason, a.amount_inr, 0, a.id FROM organiser_adjustments a WHERE a.organization_id = $1
  UNION ALL SELECT p.paid_at, 'SETTLED', NULL, 'Sent to your bank', -p.amount_inr, 0, p.id FROM market_payouts p WHERE p.organization_id = $1 AND p.status = 'PAID'`;

export type LineKind = "SALE" | "REFUND" | "AD" | "BACK" | "SETTLED";
export interface Line { day: string; kind: LineKind; what: string; qty: number; amount: number; balance: number; ref: string; bank: string }
export interface EventBook { id: string; name: string; day: string; tickets: number; sales: number; refunds: number; income: number; ads: number; costs: number; profit: number; types: { name: string; qty: number; amount: number }[] }
export interface Entry { id: string; kind: "COST" | "INCOME" | "DRAW"; category: string; amount: number; what: string; party: string; day: string; eventId: string; event: string }
export interface Accounts {
  from: string; to: string; opening: number; closing: number;
  totals: { tickets: number; orders: number; sales: number; discounts: number; refunds: number; ads: number; back: number; settled: number; income: number; costs: number; adCosts: number; profit: number };
  lines: Line[]; events: EventBook[]; entries: Entry[]; days: { day: string; sales: number }[];
}

export async function getAccounts(org: string, from: string, to: string): Promise<Accounts> {
  const pool = await db(), B = "($2::date::timestamp AT TIME ZONE 'Asia/Kolkata')", E = "(($3::date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata')", a = [org, from, to];
  const [open, lines, off, types, ads, book] = await Promise.all([
    pool.query(`SELECT COALESCE(SUM(amount),0)::int AS n FROM (${MOVES}) m WHERE m.at < ($2::date::timestamp AT TIME ZONE 'Asia/Kolkata')`, [org, from]),
    // sales are added up by day and event: a big event is one line a day, not a thousand
pool.query(`SELECT x.*, p.bank_reference AS bank FROM (SELECT to_char(${IST("m.at")},'YYYY-MM-DD') AS day, m.kind, m.event_id, MAX(m.what) AS what, SUM(m.qty)::int AS qty, SUM(m.amount)::int AS amount, MAX(m.at) AS last,
        CASE WHEN m.kind IN ('SALE','REFUND') THEN '' ELSE m.ref END AS ref FROM (${MOVES}) m WHERE m.at >= ${B} AND m.at < ${E} GROUP BY 1,2,3,8) x LEFT JOIN market_payouts p ON p.id = x.ref AND x.kind = 'SETTLED' ORDER BY x.day, x.last`, a),
    pool.query(`SELECT COUNT(*)::int AS n, COALESCE(SUM(off_inr),0)::int AS off FROM market_orders WHERE organization_id = $1 AND kind='TICKET' AND NOT is_test AND refund_state = 'NONE' AND paid_at >= ${B} AND paid_at < ${E}`, a),
    pool.query(`SELECT o.event_id AS id, MAX(o.event_name) AS name, MAX(to_char(o.event_date,'YYYY-MM-DD')) AS day, COALESCE(o.type_name,'Entry pass') AS type, SUM(o.qty) FILTER (WHERE o.refund_state='NONE')::int AS qty, SUM(o.tickets_inr) FILTER (WHERE o.refund_state='NONE')::int AS amount, SUM(o.tickets_inr)::int AS gross
      FROM market_orders o WHERE o.organization_id = $1 AND o.kind='TICKET' AND NOT o.is_test AND o.refund_state <> 'VOID' AND o.paid_at >= ${B} AND o.paid_at < ${E} GROUP BY 1,4 ORDER BY MIN(o.paid_at)`, a),
    // what ads really cost: the budget minus what came back, and the money typed next to his own links
    pool.query(`SELECT x.event_id AS id, MAX(e.title) AS name, MAX(to_char(${IST("e.starts_at")},'YYYY-MM-DD')) AS day, SUM(x.n)::int AS amount FROM (
        SELECT a.event_id, a.paid_inr - COALESCE((SELECT j.amount_inr FROM organiser_adjustments j WHERE j.ref = 'back:' || a.id),0) AS n, a.created_at AS at FROM organiser_ads a LEFT JOIN market_orders m ON m.code = a.order_code WHERE a.organization_id = $1 AND a.status <> 'WAITING' AND (a.pay_by = 'SALES' OR m.bank_matched_at IS NOT NULL)
        UNION ALL SELECT l.event_id, l.spend_inr, l.created_at FROM organiser_links l WHERE l.organization_id = $1) x JOIN events e ON e.id = x.event_id WHERE x.at >= ${B} AND x.at < ${E} AND x.n > 0 GROUP BY 1`, a),
    pool.query("SELECT b.*, to_char(b.on_date,'YYYY-MM-DD') AS day, e.title, to_char((e.starts_at AT TIME ZONE 'Asia/Kolkata'),'YYYY-MM-DD') AS eday FROM book_entries b LEFT JOIN events e ON e.id = b.event_id WHERE b.organization_id = $1 AND b.on_date BETWEEN $2::date AND $3::date ORDER BY b.on_date DESC, b.created_at DESC", a)
  ]);
  const opening = open.rows[0].n as number; let bal = opening;
  const out: Line[] = lines.rows.map((r) => { bal += r.amount; return { day: String(r.day), kind: r.kind as LineKind, what: String(r.what), qty: Math.abs(r.qty), amount: r.amount, balance: bal, ref: String(r.ref ?? ""), bank: String(r.bank ?? "") }; });
  const sum = (k: LineKind) => out.filter((l) => l.kind === k).reduce((x, l) => x + l.amount, 0), ev = new Map<string, EventBook>();
  const get = (id: unknown, name: unknown, day: unknown) => { const k = String(id ?? ""); let e = ev.get(k); if (!e) ev.set(k, (e = { id: k, name: k ? String(name ?? "Event") : "Not for one event", day: String(day ?? ""), tickets: 0, sales: 0, refunds: 0, income: 0, ads: 0, costs: 0, profit: 0, types: [] })); return e; };
  for (const t of types.rows) { const e = get(t.id, t.name, t.day); e.tickets += t.qty ?? 0; e.sales += t.gross; e.refunds += t.gross - (t.amount ?? 0); if (t.qty) e.types.push({ name: String(t.type), qty: t.qty, amount: t.amount ?? 0 }); }
  for (const x of ads.rows) get(x.id, x.name, x.day).ads += x.amount;
  const entries: Entry[] = book.rows.map((b) => ({ id: String(b.id), kind: b.kind, category: String(b.category), amount: b.amount_inr, what: String(b.what), party: String(b.party), day: String(b.day), eventId: String(b.event_id ?? ""), event: String(b.title ?? "") }));
  for (const [i, b] of entries.entries()) { const e = get(b.eventId || null, b.event, book.rows[i].eday); if (b.kind === "INCOME") e.income += b.amount; else if (b.kind === "COST") e.costs += b.amount; }
  for (const e of ev.values()) e.profit = e.sales - e.refunds + e.income - e.ads - e.costs;
  const events = [...ev.values()].sort((x, y) => (x.id ? (y.id ? y.day.localeCompare(x.day) : -1) : 1)), add = (f: (e: EventBook) => number) => events.reduce((x, e) => x + f(e), 0);
  const perDay = new Map<string, number>(); for (const l of out) if (l.kind === "SALE") perDay.set(l.day, (perDay.get(l.day) ?? 0) + l.amount);
  return {
    from, to, opening, closing: bal, lines: out, events, entries, days: [...perDay].map(([day, sales]) => ({ day, sales })),
    totals: { tickets: add((e) => e.tickets), orders: off.rows[0].n, discounts: off.rows[0].off, sales: sum("SALE"), refunds: 0 - sum("REFUND"), ads: 0 - sum("AD"), back: sum("BACK"), settled: 0 - sum("SETTLED"), income: add((e) => e.income), costs: add((e) => e.costs), adCosts: add((e) => e.ads), profit: add((e) => e.profit) }
  };
}

export interface Settlement { id: string; organiser: string; legal: string; gstin: string; pan4: string; address: string; account4: string; /** set when it was sent to a UPI ID */ upi: string; amount: number; tickets: number; deductions: number; other: number; status: string; reference: string; createdAt: string; paidAt: string | null; orders: { code: string; event: string; type: string; buyer: string; qty: number; amount: number; day: string }[]; minus: { code: string; event: string; buyer: string; amount: number }[]; adjustments: { what: string; amount: number }[] }
/** One settlement with every order inside it: what the bank transfer is made of. */
export async function getSettlement(org: string | null, id: string): Promise<Settlement | null> {
  const pool = await db(), p = (await pool.query("SELECT p.*, g.name, v.contact_name, v.gstin, v.pan_last4, v.address, COALESCE(p.account_last4, v.account_last4) AS a4 FROM market_payouts p JOIN organizations g ON g.id = p.organization_id LEFT JOIN organiser_verifications v ON v.organization_id = g.id WHERE p.id = $1 AND ($2::text IS NULL OR p.organization_id = $2)", [id, org])).rows[0];
  if (!p) return null;
  const [o, m, j] = await Promise.all([
    pool.query("SELECT code, event_name, type_name, buyer, qty, tickets_inr, paid_at FROM market_orders WHERE payout_id = $1 ORDER BY paid_at", [id]),
    pool.query("SELECT code, event_name, buyer, tickets_inr FROM market_orders WHERE recovered_payout_id = $1 ORDER BY paid_at", [id]),
    pool.query("SELECT reason, amount_inr FROM organiser_adjustments WHERE payout_id = $1 ORDER BY created_at", [id])]);
  const iso = (d: unknown) => new Date(String(d)).toISOString();
  return { id: String(p.id), organiser: String(p.name), legal: String(p.contact_name ?? ""), gstin: String(p.gstin ?? ""), pan4: String(p.pan_last4 ?? ""), address: String(p.address ?? ""), account4: String(p.a4 ?? ""), upi: p.paid_via === "UPI" ? String(p.upi_shown ?? "") : "", amount: p.amount_inr, tickets: p.tickets_inr, deductions: p.deductions_inr, other: p.other_inr ?? 0, status: String(p.status), reference: String(p.bank_reference ?? ""), createdAt: iso(p.created_at), paidAt: p.paid_at ? iso(p.paid_at) : null,
    orders: o.rows.map((r) => ({ code: String(r.code), event: String(r.event_name), type: String(r.type_name ?? ""), buyer: String(r.buyer), qty: r.qty, amount: r.tickets_inr, day: iso(r.paid_at) })), minus: m.rows.map((r) => ({ code: String(r.code), event: String(r.event_name), buyer: String(r.buyer), amount: r.tickets_inr })), adjustments: j.rows.map((r) => ({ what: String(r.reason), amount: r.amount_inr })) };
}

/** Costs and other income of an organiser. For NIGHTLIFEZ itself: money the owner took out of the ticket account. */
export async function saveEntry(org: string, raw: Record<string, unknown>, actor: Actor): Promise<void> {
  const kind = String(raw.kind ?? ""), list: readonly string[] = kind === "COST" ? COSTS : kind === "INCOME" ? INCOMES : kind === "DRAW" && org === HOUSE_ORG_ID ? DRAWS : [], category = String(raw.category ?? ""), amount = Number(raw.amount), what = String(raw.what ?? "").trim().slice(0, 80), party = String(raw.party ?? "").trim().slice(0, 60), day = raw.day, event = String(raw.eventId ?? "") || null;
  if (!list.length || !list.includes(category)) throw new Error("Please choose the kind.");
  if (!Number.isInteger(amount) || amount < 1 || amount > 100_000_000) throw new Error("Please type the amount in whole rupees.");
  if (!isDay(day) || day > today()) throw new Error("Please choose a day until today.");
  const pool = await db();
  if (event && !(await pool.query("SELECT 1 FROM events WHERE id = $1 AND organization_id = $2", [event, org])).rowCount) throw new Error("Event not found.");
  if ((await pool.query("SELECT COUNT(*)::int AS n FROM book_entries WHERE organization_id = $1", [org])).rows[0].n >= 20_000) throw new Error("Your book is full. Please write to us.");
  const id = `bk_${crypto.randomUUID().slice(0, 12)}`;
  await pool.query("INSERT INTO book_entries (id, organization_id, event_id, kind, category, amount_inr, what, party, on_date, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)", [id, org, event, kind, category, amount, what || category, party, day, actor.id]);
  await recordAuditLog({ actorUserId: actor.id, actorEmail: actor.email, actorRole: actor.role, action: "BOOK_ENTRY_ADDED", targetType: "organization", targetId: org, afterJson: { id, kind, category, amount } });
}
export async function removeEntry(org: string, id: string, actor: Actor): Promise<void> {
  const r = await (await db()).query("DELETE FROM book_entries WHERE id = $1 AND organization_id = $2 RETURNING kind, category, amount_inr", [id, org]);
  if (!r.rowCount) throw new Error("This entry is not in your book.");
  await recordAuditLog({ actorUserId: actor.id, actorEmail: actor.email, actorRole: actor.role, action: "BOOK_ENTRY_REMOVED", targetType: "organization", targetId: org, afterJson: { id, kind: r.rows[0].kind, category: r.rows[0].category, amount: r.rows[0].amount_inr } });
}

export interface OwnerAccounts {
  from: string; to: string;
  /** money of buyers in this time and whose it is */
  period: { collected: number; tickets: number; fees: number; gst: number; net: number; own: number; ads: number; refunded: number; settled: number; draws: number };
  /** the ticket account right now, only payments the bank has shown */
  now: { bank: number; organisers: number; refunds: number; ads: number; gst: number; mine: number; /** organisers who must give money back */ debts: number; /** what can really leave the account now */ free: number; checking: number; balanced: boolean };
  organisers: { id: string; name: string; tickets: number; sales: number; fees: number; net: number; settled: number; owed: number }[];
  months: { month: string; sales: number; fees: number; net: number; own: number }[];
  draws: Entry[];
}
/** For the super admin: his commission, and how much of the money in the bank belongs to others. */
export async function getOwnerAccounts(from: string, to: string): Promise<OwnerAccounts> {
  const pool = await db(), H = `'${HOUSE_ORG_ID}'`, a = [from, to], IN = (c: string) => `${c} >= ($1::date::timestamp AT TIME ZONE 'Asia/Kolkata') AND ${c} < (($2::date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata')`;
  const REAL = "NOT o.is_test AND o.refund_state <> 'VOID'", BACK = "COALESCE(o.refund_inr, o.total_inr)", R = "o.refund_state IN ('DUE','REFUNDED')", TICKET = `o.kind='TICKET' AND o.organization_id <> ${H}`, OWN = `o.kind='TICKET' AND o.organization_id = ${H}`;
  // fee we keep: all of it, or what stays with us when only the ticket price goes back
  const FEE = `CASE WHEN ${TICKET} THEN o.fee_inr - CASE WHEN ${R} THEN ${BACK} - o.tickets_inr ELSE 0 END ELSE 0 END`, MINE = `CASE WHEN ${OWN} THEN o.total_inr - CASE WHEN ${R} THEN ${BACK} ELSE 0 END ELSE 0 END`;
  const SEEN = `(o.bank_matched_at IS NOT NULL OR o.refund_state = 'REFUNDED')`;
  const [p, back, paid, orgs, orgPaid, owed, months, cash, adj, out, draws] = await Promise.all([
    pool.query(`SELECT COALESCE(SUM(o.total_inr),0)::int AS collected, COALESCE(SUM(o.tickets_inr) FILTER (WHERE ${TICKET}),0)::int AS tickets, COALESCE(SUM(${FEE}),0)::int AS fees, COALESCE(SUM(${MINE}),0)::int AS own, COALESCE(SUM(o.total_inr) FILTER (WHERE o.kind='AD'),0)::int AS ads FROM market_orders o WHERE ${REAL} AND ${IN("o.paid_at")}`, a),
    pool.query(`SELECT COALESCE(SUM(${BACK}),0)::int AS n FROM market_orders o WHERE ${REAL} AND ${R} AND ${IN("COALESCE(o.refund_due_at,o.refunded_at,o.paid_at)")}`, a),
    pool.query(`SELECT COALESCE(SUM(amount_inr),0)::int AS n FROM market_payouts WHERE status='PAID' AND ${IN("paid_at")}`, a),
    pool.query(`SELECT o.organization_id AS id, SUM(o.qty) FILTER (WHERE o.refund_state='NONE')::int AS tickets, COALESCE(SUM(o.tickets_inr) FILTER (WHERE o.refund_state='NONE'),0)::int AS sales, SUM(${FEE})::int AS fees FROM market_orders o WHERE ${REAL} AND ${TICKET} AND ${IN("o.paid_at")} GROUP BY 1`, a),
    pool.query(`SELECT organization_id AS id, SUM(amount_inr)::int AS n FROM market_payouts WHERE status='PAID' AND ${IN("paid_at")} GROUP BY 1`, a),
    // owed right now, the same sum as the organiser's own balance
    pool.query(`SELECT g.id, g.name, (COALESCE((SELECT SUM(o.tickets_inr) FROM market_orders o WHERE o.organization_id = g.id AND ${REAL} AND o.kind='TICKET' AND o.refund_state='NONE'),0) + COALESCE((SELECT SUM(j.amount_inr) FROM organiser_adjustments j WHERE j.organization_id = g.id),0) - COALESCE((SELECT SUM(p.amount_inr) FROM market_payouts p WHERE p.organization_id = g.id AND p.status='PAID'),0))::int AS owed, (COALESCE((SELECT SUM(o.tickets_inr) FROM market_orders o WHERE o.organization_id = g.id AND ${REAL} AND o.kind='TICKET' AND o.refund_state='NONE' AND ${SEEN}),0) + COALESCE((SELECT SUM(j.amount_inr) FROM organiser_adjustments j WHERE j.organization_id = g.id),0) - COALESCE((SELECT SUM(p.amount_inr) FROM market_payouts p WHERE p.organization_id = g.id AND p.status='PAID'),0))::int AS seen FROM organizations g WHERE g.created_by IS NOT NULL AND g.id <> ${H}`),
    pool.query(`SELECT to_char(${IST("o.paid_at")},'YYYY-MM') AS month, COALESCE(SUM(o.tickets_inr) FILTER (WHERE ${TICKET} AND o.refund_state='NONE'),0)::int AS sales, COALESCE(SUM(${FEE}),0)::int AS fees, COALESCE(SUM(${MINE}),0)::int AS own FROM market_orders o WHERE ${REAL} GROUP BY 1 ORDER BY 1 DESC LIMIT 12`),
    pool.query(`SELECT COALESCE(SUM(o.total_inr) FILTER (WHERE ${SEEN}),0)::int AS seen, COALESCE(SUM(o.total_inr) FILTER (WHERE NOT ${SEEN} AND o.refund_state='NONE'),0)::int AS checking, COALESCE(SUM(${BACK}) FILTER (WHERE o.refund_state='REFUNDED'),0)::int AS sentback, COALESCE(SUM(${BACK}) FILTER (WHERE o.refund_state='DUE' AND ${SEEN}),0)::int AS due,
        COALESCE(SUM(${FEE}) FILTER (WHERE ${SEEN}),0)::int AS fees, COALESCE(SUM(${MINE}) FILTER (WHERE ${SEEN}),0)::int AS own, COALESCE(SUM(o.total_inr) FILTER (WHERE o.kind='AD' AND o.refund_state='NONE' AND ${SEEN}),0)::int AS ads, COALESCE(SUM(o.tickets_inr) FILTER (WHERE ${TICKET} AND o.refund_state='NONE' AND ${SEEN}),0)::int AS tickets FROM market_orders o WHERE ${REAL}`),
    pool.query("SELECT COALESCE(SUM(amount_inr),0)::int AS n FROM organiser_adjustments"),
    pool.query("SELECT COALESCE(SUM(amount_inr),0)::int AS n FROM market_payouts WHERE status='PAID'"),
    pool.query(`SELECT b.*, to_char(b.on_date,'YYYY-MM-DD') AS day FROM book_entries b WHERE b.organization_id = ${H} AND b.kind = 'DRAW' ORDER BY b.on_date DESC, b.created_at DESC`)
  ]);
  const c = cash.rows[0], took = (k?: string) => draws.rows.filter((d) => !k || d.category === k).reduce((x, d) => x + d.amount_inr, 0), r2 = (n: number) => Math.round(n * 100) / 100;
  const fee = feeSplit(c.fees), bank = c.seen - c.sentback - out.rows[0].n - took(), organisers = c.tickets + adj.rows[0].n - out.rows[0].n, ads = c.ads - adj.rows[0].n - took("Meta top-up"), gst = r2(fee.gst - took("GST paid")), mine = r2(fee.net + c.own - took("Commission"));
  const debts = owed.rows.reduce((x, g) => x + Math.max(0, -g.seen), 0), free = Math.max(0, r2(Math.min(mine, mine - debts) + Math.min(0, ads) + Math.min(0, gst)));
  const fp = feeSplit(p.rows[0].fees), by = new Map(orgs.rows.map((r) => [String(r.id), r])), pd = new Map(orgPaid.rows.map((r) => [String(r.id), r.n as number]));
  return {
    from, to,
    period: { ...p.rows[0], gst: fp.gst, net: fp.net, refunded: back.rows[0].n, settled: paid.rows[0].n, draws: draws.rows.filter((d) => d.day >= from && d.day <= to).reduce((x, d) => x + d.amount_inr, 0) },
    now: { bank, organisers, refunds: c.due, ads, gst, mine, debts, free, checking: c.checking, balanced: Math.abs(bank - organisers - c.due - ads - gst - mine) < 0.05 },
    organisers: owed.rows.map((g) => { const x = by.get(String(g.id)), f = x?.fees ?? 0; return { id: String(g.id), name: String(g.name), tickets: x?.tickets ?? 0, sales: x?.sales ?? 0, fees: f, net: feeSplit(f).net, settled: pd.get(String(g.id)) ?? 0, owed: g.owed as number }; }).filter((g) => g.sales || g.fees || g.settled || g.owed).sort((x, y) => y.sales - x.sales || y.owed - x.owed),
    months: months.rows.map((m) => ({ month: String(m.month), sales: m.sales, fees: m.fees, net: feeSplit(m.fees).net, own: m.own })),
    draws: draws.rows.map((b) => ({ id: String(b.id), kind: "DRAW", category: String(b.category), amount: b.amount_inr, what: String(b.what), party: String(b.party), day: String(b.day), eventId: "", event: "" }))
  };
}
