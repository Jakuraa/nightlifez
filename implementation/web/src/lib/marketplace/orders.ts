import crypto from "node:crypto";
import type { PoolClient } from "pg";
import { recordAuditLog } from "../authStore.ts";
import { ring } from "./bell.ts";
import { callBot, getShopBridge, type PaidOrder } from "./bridge.ts";
import { HOUSE_ORG_ID, istDayStart } from "./config.ts";
import { feeSplit } from "./fee.ts";
import { db, openVerification, tx, type Actor } from "./organisers.ts";

export async function ensureHouseOrg(c: { query: PoolClient["query"] }): Promise<void> {
  await c.query(
    `INSERT INTO organizations (id, slug, name, legal_name, contact_email, city_slug, approval_status, tenure_label)
     VALUES ($1,'nightlifez','NIGHTLIFEZ','Jakuraa Commercial Private Limited','contact@nightlifez.com','bengaluru','APPROVED','NIGHTLIFEZ')
     ON CONFLICT (id) DO UPDATE SET approval_status = 'APPROVED', name = 'NIGHTLIFEZ', legal_name = EXCLUDED.legal_name, tenure_label = 'NIGHTLIFEZ'`,
    [HOUSE_ORG_ID]
  );
}

let lastSkipped: string[] = [];
export const skippedOrders = () => lastSkipped;
/** Copies paid WhatsApp orders into the accounts. Safe to run any number of times. */
export async function syncPaidOrders(): Promise<number> {
  const shop = getShopBridge();
  if (!shop) return 0;
  const pool = await db();
  const last = (await pool.query("SELECT COALESCE(EXTRACT(EPOCH FROM MAX(paid_at)) * 1000, 0)::float8 AS t FROM market_orders")).rows[0].t as number;
  const orders = await shop.paidSince(Math.max(0, Math.floor(last) - 3 * 864e5)); // three days of overlap, duplicates are ignored
  if (orders.length === 0) return 0;
  const fresh: PaidOrder[] = [];
  const skipped: string[] = [], sold: PaidOrder[] = [];
  const n = await tx(async (c) => {
    skipped.length = 0; fresh.length = 0; sold.length = 0;
    await ensureHouseOrg(c);
    let k = 0;
    for (const o of orders) {
      await c.query("SAVEPOINT one"); // one order that cannot be read must never stop the accounts of everybody else
      try { const added = await recordPaidOrder(c, o); k += added; if (added && !o.kind && !o.test && Date.now() - o.paidAt < 3 * 36e5) sold.push(o); if (added && o.oid && !o.kind && !o.test && Date.now() - o.paidAt < 3 * 36e5) fresh.push(o); await c.query("RELEASE SAVEPOINT one"); }
      catch (e) { await c.query("ROLLBACK TO SAVEPOINT one"); if (e instanceof Error && !(e as { code?: string }).code) skipped.push(e.message); else throw e; }
    }
    return k;
  });
  lastSkipped = skipped; if (skipped.length) console.error("[market] orders not taken into the accounts", skipped.join(" | ").slice(0, 500));
  // every sale rings: for the organiser, and for us
  for (const o of sold.slice(0, 30)) { const what = `${o.qty} ${o.qty === 1 ? "ticket" : "tickets"}`, own = !o.oid || o.oid === HOUSE_ORG_ID, inr = (n: number) => (n ? `, ₹${n.toLocaleString("en-IN")}` : ", free"); if (!own) await ring(o.oid!, "sale", `🎟️ ${what} sold${inr(o.tickets ?? 0)}`, `${o.name}. ${o.buyer || "Guest"}`, "/organiser/sell#home", `sale:${o.code}`); await ring(HOUSE_ORG_ID, "sale", `🎟️ ${what} sold${inr(o.total)}`, `${o.name}${own ? "" : " (organiser)"}`, "/admin#orders", `hsale:${o.code}`); }
  if (sold.length) await (await import("../mates/mates.ts")).mateSold(sold.map((o) => o.wa ?? "")).catch((e) => console.error("[mates] sold", e instanceof Error ? e.message : e));
  for (const org of new Set(fresh.map((o) => o.oid!))) { // the organiser hears about a sale in WhatsApp, if his free 24 hours are open
    const mine = fresh.filter((o) => o.oid === org), qty = mine.reduce((a, o) => a + o.qty, 0), sum = mine.reduce((a, o) => a + (o.tickets ?? 0), 0);
    if (((await (await db()).query("SELECT settings_json->>'tellSales' AS t FROM organiser_settings WHERE organization_id = $1", [org])).rows[0]?.t ?? "true") !== "false") await tellOrganiser(org, `🎉 ${qty} new ${qty === 1 ? "ticket" : "tickets"} ${sum ? "sold" : "booked"}\n${[...new Set(mine.map((o) => o.name))].join("\n")}${sum ? `\n\n₹${sum.toLocaleString("en-IN")} is yours. Ask for it from tomorrow in your account.` : ""}`);
  }
  return n;
}
let lastSync = 0;
/** For pages: many people who look at the same moment need only one copy. A new payment rings by itself, so nobody misses it. (Only a time is shared between requests, never a running job: Cloudflare forbids that.) */
export async function syncSoon(): Promise<number> { if (Date.now() - lastSync < 8000) return 0; lastSync = Date.now(); try { return await syncPaidOrders(); } catch (e) { lastSync = 0; throw e; } }
/** A short message to the organiser's own WhatsApp. Free, only inside the 24 hours after he wrote to us. A fault here never stops anything. */
export async function tellOrganiser(orgId: string, text: string): Promise<boolean> {
  try {
    const r = (await (await db()).query("SELECT u.phone FROM organizations g JOIN users u ON u.id = g.created_by WHERE g.id = $1", [orgId])).rows[0], wa = String(r?.phone ?? "").replace(/\D/g, "");
    return wa ? await callBot<boolean>(wa, "notice", text, { label: "Open my account", url: "https://partner.nightlifez.com/" }) : false;
  } catch (e) { console.warn("[organiser notice]", e instanceof Error ? e.message : e); return false; }
}

async function recordPaidOrder(c: PoolClient, o: PaidOrder): Promise<number> {
  let org = HOUSE_ORG_ID, tickets = o.total, fee = 0;
  if (o.kind === "ad") await c.query("UPDATE organiser_ads SET status = 'CHECKING', order_code = $2 WHERE id = $1 AND (status = 'WAITING' OR (status = 'REFUSED' AND order_code = $2 AND campaign_id IS NULL AND note = 'Not paid'))", [o.adId ?? "", o.code]); // a budget for ads is not a ticket sale
  else if (o.oid && o.oid !== HOUSE_ORG_ID) {
    if (!Number.isInteger(o.tickets) || !Number.isInteger(o.fee) || o.tickets! + o.fee! !== o.total) throw new Error(`Order ${o.code}: ticket price and fee do not add up.`);
    if (!(await c.query("SELECT 1 FROM organizations WHERE id = $1", [o.oid])).rowCount) throw new Error(`Order ${o.code}: unknown organiser.`);
    org = o.oid; tickets = o.tickets!; fee = o.fee!;
  }
  const r = await c.query(
    `INSERT INTO market_orders (code, organization_id, event_id, event_name, event_when, event_date, place, qty, tickets_inr, fee_inr, total_inr, buyer, age, gender, phone, pass_id, proof, is_test, paid_at, type_id, type_name, admits, src, kind, promo, off_inr, answers_json, bank_matched_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,to_timestamp($19::float8/1000),$20,$21,$22,$23,$24,$25,$26,$27,CASE WHEN $11 = 0 THEN NOW() END) ON CONFLICT (code) DO NOTHING`,
    [o.code, org, o.eid ?? null, o.name, o.when, /^\d{4}-\d\d-\d\d$/.test(o.iso) ? o.iso : null, o.place ?? "", o.qty, tickets, fee, o.total, o.buyer || "Guest", o.age, o.gender || null, o.wa, o.pass ?? null, o.proof ?? null, !!o.test, o.paidAt, o.tid ?? null, o.tn ?? null, Math.max(1, Math.min(20, Number(o.admits) || 1)), o.src ? String(o.src).slice(0, 40) : null, o.kind === "ad" ? "AD" : "TICKET", o.promo ?? null, Math.max(0, Math.round(Number(o.off) || 0)), o.ans?.length ? JSON.stringify(o.ans) : null]
  );
  // paid in the same minutes in which the event was cancelled: the buyer gets his money back, the organiser is not paid for it
  if (r.rowCount && org !== HOUSE_ORG_ID && o.eid) await c.query("UPDATE market_orders SET refund_state = 'DUE', refund_due_at = NOW(), refund_reason = 'Event cancelled' WHERE code = $1 AND EXISTS (SELECT 1 FROM events WHERE id = $2 AND lifecycle_status = 'CANCELLED')", [o.code, o.eid]);
  return r.rowCount ?? 0;
}

// ---- matching with the bank statement ----
export interface BankRow { reference: string; date: string; amount: number; narration: string }
function csvRows(text: string): string[][] {
  const sep = (text.split("\n", 12).join("\n").match(/\t/g)?.length ?? 0) > 5 ? "\t" : ",";
  const out: string[][] = []; let row: string[] = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; }
    else if (ch === '"') q = true;
    else if (ch === sep) { row.push(cell.trim()); cell = ""; }
    else if (ch === "\n") { row.push(cell.replace(/\r$/, "").trim()); out.push(row); row = []; cell = ""; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell.replace(/\r$/, "").trim()); out.push(row); }
  return out;
}
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
function isoDate(s: string): string | null {
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/); if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{1,2})[-/. ](\d{1,2}|[A-Za-z]{3})[a-z]*[-/. ](\d{4}|\d{2})\b/); if (!m) return null;
  const mon = /^\d+$/.test(m[2]!) ? Number(m[2]) : MONTHS.indexOf(m[2]!.toLowerCase()) + 1; // Indian statements are day first
  const day = Number(m[1]); if (mon < 1 || mon > 12 || day < 1 || day > 31) return null;
  return `${m[3]!.length === 2 ? "20" + m[3] : m[3]}-${String(mon).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}
const money = (s: string | undefined): number => { const n = Number(String(s ?? "").replace(/[₹,\s]|cr\.?$|rs\.?/gi, "")); return Number.isFinite(n) ? n : 0; };

/** Reads the credits out of a bank statement saved as CSV. Finds the columns by their headings. */
export function parseBankStatement(text: string): BankRow[] {
  const rows = csvRows(text.replace(/^\uFEFF/, ""));
  const h = rows.findIndex((r) => r.some((c) => /date/i.test(c)) && r.some((c) => /credit|deposit/i.test(c)));
  if (h < 0) throw new Error("I can't find the Date and Credit/Deposit columns. Please download the statement as CSV from your bank.");
  const head = rows[h]!, col = (rx: RegExp) => head.findIndex((c) => rx.test(c));
  const cDate = col(/date/i), cCredit = col(/credit|deposit/i), cText = col(/narration|particular|description|remark|details/i), cRef = col(/ref|utr|cheque|chq|tran.*id/i);
  const out: BankRow[] = [], seen = new Map<string, number>();
  for (const r of rows.slice(h + 1)) {
    const date = isoDate(r[cDate] ?? ""), amount = money(r[cCredit]);
    if (!date || amount <= 0 || !Number.isInteger(amount)) continue; // orders are always whole rupees
    const narration = (cText >= 0 ? r[cText] : "") || "", own = cRef >= 0 ? (r[cRef] ?? "").replace(/^0+$/, "") : "";
    const utr = `${own} ${narration}`.match(/(?<!\d)\d{12}(?!\d)/)?.[0];
    let reference = utr ?? (own ? `REF-${date}-${own}` : `ROW-${date}-${crypto.createHash("sha256").update(narration).digest("hex").slice(0, 16)}`);
    if (!utr) { const k = `${reference}|${amount}`, n = (seen.get(k) ?? 0) + 1; seen.set(k, n); reference = `${reference}-${amount}-${n}`; }
    out.push({ reference, date, amount, narration: narration.slice(0, 300) });
  }
  return out;
}

export async function importBankStatement(text: string, actor: Actor) {
  const rows = parseBankStatement(text);
  if (rows.length === 0) throw new Error("There is no money received in this file.");
  if (rows.length > 5000) throw new Error("This file is too long. Please use a shorter period.");
  return tx(async (c) => {
    await c.query("SELECT pg_advisory_xact_lock(hashtext('market:bank'))");
    let added = 0;
    for (const r of rows)
      added += (await c.query("INSERT INTO bank_credits (id, reference, credited_on, amount_inr, narration) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (reference) DO NOTHING", [`crd_${crypto.randomUUID()}`, r.reference, r.date, r.amount, r.narration])).rowCount ?? 0;
    const matched = await matchCredits(c);
    await recordAuditLog({ actorUserId: actor.id, actorEmail: actor.email, actorRole: actor.role, action: "BANK_STATEMENT_IMPORTED", targetType: "bank", targetId: "statement", afterJson: { rows: rows.length, added, matched } }, c);
    return { read: rows.length, added, matched };
  });
}
/** One credit pays one order: same amount, credited on the day of the order or up to 2 days later. */
async function matchCredits(c: PoolClient): Promise<number> {
  const orders = (await c.query("SELECT code, total_inr, to_char(paid_at AT TIME ZONE 'Asia/Kolkata','YYYY-MM-DD') AS d FROM market_orders WHERE bank_credit_id IS NULL AND total_inr > 0 AND NOT is_test AND refund_state <> 'VOID' ORDER BY paid_at FOR UPDATE")).rows;
  let n = 0;
  for (const o of orders) {
    const cr = (await c.query("SELECT id FROM bank_credits WHERE order_code IS NULL AND amount_inr = $1 AND credited_on BETWEEN $2::date AND $2::date + 2 ORDER BY credited_on, created_at LIMIT 1 FOR UPDATE", [o.total_inr, o.d])).rows[0];
    if (!cr) continue;
    await linkCredit(c, String(o.code), String(cr.id)); n++;
  }
  return n;
}
async function linkCredit(c: PoolClient, code: string, creditId: string) {
  await c.query("UPDATE bank_credits SET order_code = $2 WHERE id = $1", [creditId, code]);
  await c.query("UPDATE market_orders SET bank_credit_id = $2, bank_matched_at = NOW() WHERE code = $1", [code, creditId]);
}
/** The owner saw the money in the bank app and types its 12-digit reference. */
export async function confirmMoney(code: string, reference: string, actor: Actor) {
  const ref = reference.replace(/\s/g, "");
  if (!/^\d{12}$/.test(ref)) throw new Error("Please type the 12-digit UPI reference (UTR) from your bank app.");
  return tx(async (c) => {
    await c.query("SELECT pg_advisory_xact_lock(hashtext('market:bank'))");
    const o = (await c.query("SELECT total_inr, bank_credit_id, refund_state, to_char(paid_at AT TIME ZONE 'Asia/Kolkata','YYYY-MM-DD') AS d FROM market_orders WHERE code = $1 FOR UPDATE", [code])).rows[0];
    if (!o) throw new Error("Order not found.");
    if (o.bank_credit_id) throw new Error("This order is already matched.");
    if (o.refund_state === "VOID") await c.query("UPDATE market_orders SET refund_state = 'NONE', refund_reason = NULL WHERE code = $1", [code]); // the money came after all
    let cr = (await c.query("SELECT id, amount_inr, order_code FROM bank_credits WHERE reference = $1 FOR UPDATE", [ref])).rows[0];
    if (cr?.order_code) throw new Error("This reference is already used for another order.");
    if (cr && cr.amount_inr !== o.total_inr) throw new Error(`The bank shows ₹${cr.amount_inr} for this reference, the order is ₹${o.total_inr}.`);
    if (!cr) cr = (await c.query("INSERT INTO bank_credits (id, reference, credited_on, amount_inr, narration) VALUES ($1,$2,$3,$4,'Typed by the owner') RETURNING id", [`crd_${crypto.randomUUID()}`, ref, o.d, o.total_inr])).rows[0];
    await linkCredit(c, code, String(cr.id));
    await recordAuditLog({ actorUserId: actor.id, actorEmail: actor.email, actorRole: actor.role, action: "ORDER_MONEY_CONFIRMED", targetType: "market_order", targetId: code, afterJson: { reference: ref } }, c);
  });
}

// ---- settlement: the day after the sale ----
const DUE = `o.payout_id IS NULL AND o.refund_state = 'NONE' AND o.bank_matched_at IS NOT NULL AND NOT o.is_test AND o.organization_id <> '${HOUSE_ORG_ID}'`;
const OWED_BACK = "o.payout_id IS NOT NULL AND o.refund_state <> 'NONE' AND o.recovered_payout_id IS NULL AND NOT o.is_test";

const ASKED = "SELECT id, before_at FROM payout_requests WHERE organization_id = $1 AND status = 'OPEN' FOR UPDATE";
/** What an organiser can ask for right now: all sales before today, minus refunds and ads taken from sales. */
async function balance(c: { query: PoolClient["query"] }, org: string, now = new Date()) {
  const before = istDayStart(now), r = (await c.query(
    `SELECT COALESCE(SUM(o.tickets_inr) FILTER (WHERE o.payout_id IS NULL AND o.refund_state='NONE' AND o.paid_at < $2),0)::int AS due,
       COALESCE(SUM(o.tickets_inr) FILTER (WHERE o.payout_id IS NULL AND o.refund_state='NONE' AND o.paid_at < $2 AND o.bank_matched_at IS NOT NULL),0)::int AS sure,
       COALESCE(SUM(o.tickets_inr) FILTER (WHERE o.payout_id IS NULL AND o.refund_state='NONE' AND o.paid_at >= $2),0)::int AS today,
       COALESCE(SUM(o.tickets_inr) FILTER (WHERE o.payout_id IS NOT NULL AND o.refund_state<>'NONE' AND o.recovered_payout_id IS NULL),0)::int AS back,
       (SELECT COALESCE(SUM(amount_inr),0)::int FROM organiser_adjustments WHERE organization_id = $1 AND payout_id IS NULL) AS other
     FROM market_orders o WHERE o.organization_id = $1 AND NOT o.is_test`, [org, before])).rows[0] as { due: number; sure: number; today: number; back: number; other: number };
  return { canAsk: Math.max(0, r.due - r.back + r.other), sure: Math.max(0, r.sure - r.back + r.other), today: r.today };
}
export const organiserBalance = async (org: string) => balance(await db(), org);

/** "Request my money": the organiser asks, the owner sees it at once and pays. Money the bank did not show yet joins as soon as it is matched. */
export async function askForMoney(org: string, actor: Actor, now = new Date()) {
  const asked = await tx(async (c) => {
    await c.query("SELECT pg_advisory_xact_lock(hashtext('market:payouts'))");
    const v = (await c.query("SELECT g.approval_status, v.status, v.payouts_paused FROM organizations g JOIN organiser_verifications v ON v.organization_id = g.id WHERE g.id = $1", [org])).rows[0];
    if (!v || v.approval_status !== "APPROVED" || v.status !== "APPROVED") throw new Error("Your account must be approved first.");
    if (v.payouts_paused) throw new Error("Your settlements are on hold. Please write to us on WhatsApp.");
    if ((await c.query(ASKED, [org])).rowCount || (await c.query("SELECT 1 FROM market_payouts WHERE organization_id = $1 AND status = 'READY'", [org])).rowCount) throw new Error("You already asked. We are on it.");
    const b = await balance(c, org, now); if (b.canAsk <= 0) throw new Error("There is nothing to ask for yet. Today's sales open tomorrow.");
    await c.query("INSERT INTO payout_requests (id, organization_id, asked_inr, before_at, created_by) VALUES ($1,$2,$3,$4,$5)", [`rq_${crypto.randomUUID().slice(0, 12)}`, org, b.canAsk, istDayStart(now), actor.id]);
    await recordAuditLog({ actorUserId: actor.id, actorEmail: actor.email, actorRole: actor.role, action: "PAYOUT_REQUESTED", targetType: "organization", targetId: org, afterJson: { amount: b.canAsk } }, c);
    return b.canAsk;
  });
  await settleRequests(actor, now);
  await ring(HOUSE_ORG_ID, "money", `💸 An organiser asks for ₹${asked.toLocaleString("en-IN")}`, String((await (await db()).query("SELECT name FROM organizations WHERE id = $1", [org])).rows[0]?.name ?? ""), "/admin#money");
  return { asked };
}
/** Turns open requests into settlements as soon as all their sales are matched with the bank. */
export async function settleRequests(actor: Actor, now = new Date()) {
  const open = (await (await db()).query("SELECT organization_id AS org, before_at FROM payout_requests WHERE status = 'OPEN'")).rows;
  for (const q of open) {
    const wait = (await (await db()).query("SELECT 1 FROM market_orders WHERE organization_id = $1 AND payout_id IS NULL AND refund_state = 'NONE' AND bank_matched_at IS NULL AND NOT is_test AND paid_at < $2 LIMIT 1", [q.org, q.before_at])).rowCount;
    if (wait) continue;
    const { made } = await preparePayouts(actor, now, String(q.org));
    // everything he asked for was refunded or used meanwhile: the request ends, so he can ask again later
    if (!made.length && (await organiserBalance(String(q.org))).canAsk <= 0) await (await db()).query("UPDATE payout_requests SET status = 'CLOSED', done_at = NOW() WHERE organization_id = $1 AND status = 'OPEN'", [q.org]);
  }
}

/** Makes one payout per organiser from all sales before today that are matched with the bank. With `only`, just for one organiser. */
export async function preparePayouts(actor: Actor, now = new Date(), only: string | null = null) {
  const before = istDayStart(now);
  return tx(async (c) => {
    await c.query("SELECT pg_advisory_xact_lock(hashtext('market:payouts'))");
    const orgs = (await c.query(
      `SELECT g.id FROM organizations g JOIN organiser_verifications v ON v.organization_id = g.id
       WHERE g.approval_status = 'APPROVED' AND v.status = 'APPROVED' AND NOT v.payouts_paused AND g.id <> '${HOUSE_ORG_ID}' AND ($2::text IS NULL OR g.id = $2)
         AND (EXISTS (SELECT 1 FROM market_orders o WHERE ${DUE} AND o.organization_id = g.id AND o.paid_at < $1) OR EXISTS (SELECT 1 FROM organiser_adjustments a WHERE a.organization_id = g.id AND a.payout_id IS NULL AND a.amount_inr > 0)) ORDER BY 1`, [before, only])).rows.map((r) => String(r.id));
    const made: { organizationId: string; id: string; amount: number }[] = [], waiting: { organizationId: string; owes: number }[] = [];
    for (const org of orgs) {
      const due = (await c.query(`SELECT o.code, o.tickets_inr FROM market_orders o WHERE ${DUE} AND o.organization_id = $1 AND o.paid_at < $2 FOR UPDATE`, [org, before])).rows;
      const back = (await c.query(`SELECT o.code, o.tickets_inr FROM market_orders o WHERE ${OWED_BACK} AND o.organization_id = $1 FOR UPDATE`, [org])).rows;
      const adj = (await c.query("SELECT id, amount_inr FROM organiser_adjustments WHERE organization_id = $1 AND payout_id IS NULL FOR UPDATE", [org])).rows; // ads paid from sales, ad money that was not spent
      const sum = (l: { tickets_inr: number }[]) => l.reduce((a, x) => a + Number(x.tickets_inr), 0), tickets = sum(due), minus = sum(back), other = adj.reduce((a, x) => a + Number(x.amount_inr), 0), amount = tickets - minus + other;
      if (amount <= 0) { if (minus > 0 || other < 0) waiting.push({ organizationId: org, owes: -amount }); continue; } // carried over to the next sale
      const id = `pay_${crypto.randomUUID().slice(0, 12)}`;
      await c.query("INSERT INTO market_payouts (id, organization_id, tickets_inr, deductions_inr, amount_inr, order_count, created_by, other_inr, account_last4) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,(SELECT account_last4 FROM organiser_verifications WHERE organization_id = $2))", [id, org, tickets, minus, amount, due.length, actor.id, other]);
      await c.query("UPDATE market_orders SET payout_id = $1 WHERE code = ANY($2::text[])", [id, due.map((x) => x.code)]);
      if (back.length) await c.query("UPDATE market_orders SET recovered_payout_id = $1 WHERE code = ANY($2::text[])", [id, back.map((x) => x.code)]);
      if (adj.length) await c.query("UPDATE organiser_adjustments SET payout_id = $1 WHERE id = ANY($2::text[])", [id, adj.map((x) => x.id)]);
      await c.query("UPDATE payout_requests SET status = 'DONE', done_at = NOW() WHERE organization_id = $1 AND status = 'OPEN'", [org]);
      await recordAuditLog({ actorUserId: actor.id, actorEmail: actor.email, actorRole: actor.role, action: "PAYOUT_PREPARED", targetType: "market_payout", targetId: id, afterJson: { org, tickets, minus, other, amount } }, c);
      made.push({ organizationId: org, id, amount });
    }
    return { made, waiting };
  });
}
export async function markPayoutPaid(id: string, bankReference: string, actor: Actor, via: "BANK" | "UPI" = "BANK") {
  const ref = bankReference.replace(/\s/g, "").toUpperCase();
  if (!/^[A-Z0-9]{10,30}$/.test(ref)) throw new Error("Please type the reference number from your bank or UPI app.");
  const org = await tx(async (c) => {
    const p = (await c.query("SELECT * FROM market_payouts WHERE id = $1 FOR UPDATE", [id])).rows[0];
    if (!p) throw new Error("Payout not found.");
    if (p.status === "PAID") throw new Error("This payout is already marked as paid.");
    const v = (await c.query("SELECT v.status, v.payouts_paused, v.account_last4, v.upi_shown FROM organiser_verifications v WHERE v.organization_id = $1", [p.organization_id])).rows[0];
    if (v?.status !== "APPROVED") throw new Error("This organiser's bank details are new. Please approve them first, then pay.");
    if (via === "UPI" && !v.upi_shown) throw new Error("This organiser has given no UPI ID. Please pay to the bank account.");
    if ((await c.query("SELECT 1 FROM market_payouts WHERE UPPER(bank_reference) = $1", [ref])).rowCount) throw new Error("This reference number is already used for another payout.");
    await c.query("UPDATE market_payouts SET status = 'PAID', bank_reference = $2, paid_by = $3, paid_at = NOW(), account_last4 = $4, paid_via = $5, upi_shown = $6 WHERE id = $1", [id, ref, actor.id, v.account_last4, via, via === "UPI" ? v.upi_shown : null]);
    await recordAuditLog({ actorUserId: actor.id, actorEmail: actor.email, actorRole: actor.role, action: "PAYOUT_PAID", targetType: "market_payout", targetId: id, afterJson: { ref, amount: p.amount_inr, via } }, c);
    return { id: String(p.organization_id), amount: p.amount_inr as number };
  });
  await ring(org.id, "money", `💸 ₹${org.amount.toLocaleString("en-IN")} is on the way`, `Bank reference ${ref}`, "/organiser/sell#money");
  await tellOrganiser(org.id, `💸 ₹${org.amount.toLocaleString("en-IN")} is on the way to your bank.\nReference: ${ref}`);
}

/** An unpaid payout is undone if one of its orders must be refunded, so the organiser is never paid for it. */
export async function markRefundDue(codes: string[], reason: string, actor: Actor, onlyTicket = false) {
  return tx(async (c) => {
    await c.query("SELECT pg_advisory_xact_lock(hashtext('market:payouts'))");
    const l = (await c.query("SELECT o.code, o.payout_id, p.status AS pstatus FROM market_orders o LEFT JOIN market_payouts p ON p.id = o.payout_id WHERE o.code = ANY($1::text[]) AND o.refund_state = 'NONE' FOR UPDATE OF o", [codes])).rows;
    if (codes.length === 1 && !l.length) throw new Error("This order is refunded already.");
    const undo = [...new Set(l.filter((x) => x.pstatus === "READY").map((x) => String(x.payout_id)))];
    for (const p of undo) {
      await c.query("UPDATE market_orders SET payout_id = NULL WHERE payout_id = $1", [p]);
      await c.query("UPDATE market_orders SET recovered_payout_id = NULL WHERE recovered_payout_id = $1", [p]);
      await c.query("UPDATE organiser_adjustments SET payout_id = NULL WHERE payout_id = $1", [p]);
      // the organiser asked for it, so his request stays open for the rest
      await c.query("INSERT INTO payout_requests (id, organization_id, asked_inr, before_at, created_by) SELECT $2, organization_id, amount_inr, created_at, created_by FROM market_payouts WHERE id = $1 ON CONFLICT DO NOTHING", [p, `rq_${crypto.randomUUID().slice(0, 12)}`]);
      await c.query("DELETE FROM market_payouts WHERE id = $1 AND status = 'READY'", [p]);
    }
    // a cancelled event gives back everything, a buyer who cancels himself gets the ticket price and the booking fee stays
    await c.query("UPDATE market_orders SET refund_state = CASE WHEN total_inr = 0 THEN 'REFUNDED' ELSE 'DUE' END, refund_due_at = NOW(), refund_reason = $2, refund_inr = CASE WHEN $3 THEN tickets_inr ELSE total_inr END WHERE code = ANY($1::text[])", [l.map((x) => x.code), reason.slice(0, 200), onlyTicket]);
    if (l.length) await recordAuditLog({ actorUserId: actor.id, actorEmail: actor.email, actorRole: actor.role, action: "REFUND_DUE", targetType: "market_order", targetId: l.map((x) => x.code).join(",").slice(0, 200), afterJson: { reason, undonePayouts: undo } }, c);
    return { marked: l.length, undone: undo.length };
  });
}
/** The money of an order never reached the bank: the order leaves all accounts and its pass no longer opens the door. */
export async function markNotReceived(code: string, actor: Actor) {
  return tx(async (c) => {
    const r = await c.query("UPDATE market_orders SET refund_state = 'VOID', refund_reason = 'Money not received', refund_due_at = NOW() WHERE code = $1 AND refund_state = 'NONE' AND bank_matched_at IS NULL AND payout_id IS NULL RETURNING total_inr", [code]);
    if (!r.rowCount) throw new Error("This order is matched with the bank already.");
    await recordAuditLog({ actorUserId: actor.id, actorEmail: actor.email, actorRole: actor.role, action: "ORDER_NOT_RECEIVED", targetType: "market_order", targetId: code, afterJson: { total: r.rows[0].total_inr } }, c);
  });
}
export async function markRefundPaid(code: string, reference: string, actor: Actor) {
  const ref = reference.replace(/\s/g, "").toUpperCase();
  if (!/^[A-Z0-9]{10,30}$/.test(ref)) throw new Error("Please type the reference number of the refund payment.");
  return tx(async (c) => {
    const r = await c.query("UPDATE market_orders SET refund_state = 'REFUNDED', refund_reference = $2, refunded_at = NOW() WHERE code = $1 AND refund_state = 'DUE'", [code, ref]);
    if (!r.rowCount) throw new Error("This order is not waiting for a refund.");
    await recordAuditLog({ actorUserId: actor.id, actorEmail: actor.email, actorRole: actor.role, action: "REFUND_PAID", targetType: "market_order", targetId: code, afterJson: { ref } }, c);
  });
}

// ---- the same statement for both dashboards ----
export type OrderStage = "FREE" | "TEST" | "CHECKING" | "MATCHED" | "READY" | "PAID" | "REFUND DUE" | "REFUNDED" | "NOT RECEIVED";
export interface StatementOrder { type: string; code: string; event: string; when: string; qty: number; tickets: number; fee: number; total: number; buyer: string; paidAt: string; stage: OrderStage; refund: number; organizationId: string; promo: string; off: number; ad: boolean; answers: { q: string; a: string }[] }
export interface Statement {
  totals: { sold: number; passes: number; toCome: number; paidOut: number; owes: number };
  orders: StatementOrder[];
  /** the open "request my money", and what can be asked for now (one organiser only) */
  ask?: { canAsk: number; today: number; open: { amount: number; at: string } | null };
  payouts: { id: string; organizationId: string; tickets: number; deductions: number; other: number; amount: number; orders: number; status: string; reference: string | null; createdAt: string; paidAt: string | null }[];
}
const iso = (d: unknown) => (d ? new Date(String(d)).toISOString() : null);
export async function getStatement(orgId: string | null, limit = 300): Promise<Statement> {
  const pool = await db(), w = orgId ? "WHERE o.organization_id = $1" : "WHERE $1::text IS NULL";
  const [t, o, p] = await Promise.all([
    pool.query(
      `SELECT COALESCE(SUM(o.tickets_inr) FILTER (WHERE o.refund_state='NONE'),0)::int AS sold, COALESCE(SUM(o.qty) FILTER (WHERE o.refund_state='NONE'),0)::int AS passes,
         COALESCE(SUM(o.tickets_inr) FILTER (WHERE o.refund_state='NONE' AND (p.id IS NULL OR p.status='READY')),0)::int AS open,
         COALESCE(SUM(o.tickets_inr) FILTER (WHERE o.refund_state<>'NONE' AND o.payout_id IS NOT NULL AND (o.recovered_payout_id IS NULL OR r.status='READY')),0)::int AS owes
       FROM market_orders o LEFT JOIN market_payouts p ON p.id=o.payout_id LEFT JOIN market_payouts r ON r.id=o.recovered_payout_id ${w} AND NOT o.is_test`, [orgId]),
    pool.query(`SELECT * FROM (SELECT o.*, p.status AS pstatus, ROW_NUMBER() OVER (ORDER BY o.paid_at DESC) AS rn FROM market_orders o LEFT JOIN market_payouts p ON p.id=o.payout_id ${w}) z
      WHERE rn <= $2 OR (NOT is_test AND total_inr > 0 AND (refund_state = 'DUE' OR (refund_state = 'NONE' AND bank_matched_at IS NULL))) ORDER BY paid_at DESC LIMIT 5000`, [orgId, limit]),
    pool.query(`SELECT * FROM market_payouts o ${w} ORDER BY created_at DESC LIMIT 200`, [orgId])
  ]);
  const paid = (await pool.query(`SELECT COALESCE(SUM(amount_inr),0)::int AS n FROM market_payouts o ${w} AND status='PAID'`, [orgId])).rows[0].n as number, x = t.rows[0];
  let ask: Statement["ask"];
  if (orgId) { const [b, q] = await Promise.all([balance(pool, orgId), pool.query("SELECT asked_inr AS n, created_at AS at FROM payout_requests WHERE organization_id = $1 AND status = 'OPEN' UNION ALL SELECT amount_inr, created_at FROM market_payouts WHERE organization_id = $1 AND status = 'READY' LIMIT 1", [orgId])]); ask = { canAsk: b.canAsk, today: b.today, open: q.rows[0] ? { amount: q.rows[0].n, at: iso(q.rows[0].at)! } : null }; }
  return {
    ...(ask ? { ask } : {}),
    totals: { sold: x.sold, passes: x.passes, toCome: x.open, paidOut: paid, owes: x.owes },
    orders: o.rows.map((r) => ({
      type: String(r.type_name ?? ""), code: String(r.code), event: String(r.event_name), when: String(r.event_when), qty: r.qty, tickets: r.tickets_inr, fee: r.fee_inr, total: r.total_inr, buyer: String(r.buyer), paidAt: iso(r.paid_at)!, organizationId: String(r.organization_id), promo: String(r.promo ?? ""), off: r.off_inr ?? 0, ad: r.kind === "AD", answers: r.answers_json ?? [], refund: r.refund_state === "DUE" || r.refund_state === "REFUNDED" ? r.refund_inr ?? r.total_inr : 0,
      stage: r.is_test ? "TEST" : r.refund_state === "VOID" ? "NOT RECEIVED" : r.total_inr === 0 ? "FREE" : r.refund_state === "DUE" ? "REFUND DUE" : r.refund_state === "REFUNDED" ? "REFUNDED" : r.pstatus === "PAID" ? "PAID" : r.pstatus === "READY" ? "READY" : r.bank_matched_at ? "MATCHED" : "CHECKING"
    })),
    payouts: p.rows.map((r) => ({ id: String(r.id), organizationId: String(r.organization_id), tickets: r.tickets_inr, deductions: r.deductions_inr, other: r.other_inr ?? 0, amount: r.amount_inr, orders: r.order_count, status: String(r.status), reference: r.bank_reference ? String(r.bank_reference) : null, createdAt: iso(r.created_at)!, paidAt: iso(r.paid_at) }))
  };
}

/** The owner's money page. */
export async function getAdminMoney(actor: Actor, papers = true) {
  const pool = await db();
  const [st, fee, orgs, credits, asks] = await Promise.all([
    getStatement(null),
    pool.query(`SELECT COALESCE(SUM(CASE WHEN refund_state='NONE' THEN fee_inr WHEN refund_state IN ('DUE','REFUNDED') AND kind='TICKET' AND organization_id<>'${HOUSE_ORG_ID}' THEN total_inr-COALESCE(refund_inr,total_inr) ELSE 0 END),0)::int AS fees, COALESCE(SUM(total_inr) FILTER (WHERE refund_state='NONE'),0)::int AS collected,
      COALESCE(SUM(total_inr) FILTER (WHERE organization_id='${HOUSE_ORG_ID}' AND kind='TICKET' AND refund_state='NONE'),0)::int AS own, COALESCE(SUM(total_inr) FILTER (WHERE kind='AD' AND refund_state='NONE'),0)::int AS adbudget,
      (SELECT COALESCE(SUM(o.tickets_inr),0)::int FROM market_orders o LEFT JOIN market_payouts p ON p.id=o.payout_id WHERE NOT o.is_test AND o.refund_state='NONE' AND o.organization_id<>'${HOUSE_ORG_ID}' AND (p.id IS NULL OR p.status='READY')) AS open
      FROM market_orders WHERE NOT is_test`),
    pool.query("SELECT id, name FROM organizations"),
    pool.query("SELECT reference, to_char(credited_on,'YYYY-MM-DD') AS d, amount_inr, narration FROM bank_credits WHERE order_code IS NULL ORDER BY credited_on DESC LIMIT 100"),
    pool.query(`SELECT q.id, q.organization_id AS org, q.asked_inr AS amount, q.created_at AS at, (SELECT COALESCE(json_agg(json_build_object('code', o.code, 'buyer', o.buyer, 'total', o.total_inr)), '[]') FROM market_orders o WHERE o.organization_id = q.organization_id AND o.payout_id IS NULL AND o.refund_state = 'NONE' AND o.bank_matched_at IS NULL AND NOT o.is_test AND o.paid_at < q.before_at) AS waits FROM payout_requests q WHERE q.status = 'OPEN' ORDER BY q.created_at`)
  ]);
  const bank: Record<string, { holder: string; account: string; ifsc: string; upi: string }> = {};
  if (papers) for (const org of new Set(st.payouts.filter((p) => p.status === "READY").map((p) => p.organizationId))) {
    if ((await pool.query("SELECT status FROM organiser_verifications WHERE organization_id = $1", [org])).rows[0]?.status !== "APPROVED") continue; // new, unchecked bank details are never shown for a payment
    const v = await openVerification(org, actor);
    if (v) bank[org] = { holder: v.bankHolder, account: v.bankAccount, ifsc: v.ifsc, upi: v.upiId ?? "" };
  }
  st.totals.toCome = fee.rows[0].open as number; // organisers only, never our own events
  return { ...st, fees: { total: fee.rows[0].fees as number, ...feeSplit(fee.rows[0].fees as number) }, collected: fee.rows[0].collected as number, own: fee.rows[0].own as number, adBudget: fee.rows[0].adbudget as number, asks: asks.rows.map((q) => ({ id: String(q.id), org: String(q.org), amount: q.amount as number, at: iso(q.at)!, waits: q.waits as { code: string; buyer: string; total: number }[] })), names: Object.fromEntries(orgs.rows.map((r) => [r.id, r.name])) as Record<string, string>, unknownCredits: credits.rows, bank };
}
