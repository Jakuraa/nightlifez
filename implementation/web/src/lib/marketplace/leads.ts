import crypto from "node:crypto";
import { recordAuditLog } from "../authStore.ts";
import { getInsights, type Period } from "../insights/service.ts";
import { HOUSE_ORG_ID } from "./config.ts";
import { saveContact, syncContacts } from "./contacts.ts";
import { db, type Actor } from "./organisers.ts";

/** What the owner decided after talking to an organiser. Only he changes it. */
export const LEAD_STATUS = ["NOT_SPOKEN", "PENDING", "CONVERTED", "NOT_CONVERTED"] as const;
export type LeadStatus = (typeof LEAD_STATUS)[number];
export const STATUS_NAME: Record<LeadStatus, string> = { NOT_SPOKEN: "Not spoken yet", PENDING: "Pending", CONVERTED: "Converted", NOT_CONVERTED: "Not converted" };
/** How far an organiser really came. Worked out from the account, never typed. */
export const STEPS = ["Only in contact", "Logged in", "Brand created", "Event added", "Details sent", "Approved", "Event on sale", "First sale"] as const;
export interface Lead { phone: string; name: string; brand: string; orgId: string | null; city: string; source: string; step: number; status: LeadStatus; note: string; nextOn: string; calls: number; calledAt: string | null; first: string; last: string; updatedAt: string | null }

const DIGITS = "regexp_replace(COALESCE(%,''), '\\D', '', 'g')";
/** One spelling for a number: 91 and ten digits. */
const P = (col: string) => { const d = DIGITS.replace("%", col); return `CASE WHEN LENGTH(${d}) = 10 THEN '91' || ${d} ELSE ${d} END`; };
export const leadPhone = (raw: unknown): string => { const d = String(raw ?? "").replace(/\D/g, "").replace(/^0(?=\d{10}$)/, ""); return d.length === 10 ? `91${d}` : d; };
const iso = (x: unknown) => (x ? new Date(x as string).toISOString() : null);

export async function listLeads(): Promise<Lead[]> {
  // an organiser's staff also log in on partner.nightlifez.com: they are not leads, unless the owner added them by hand or they have their own brand
  const r = await (await db()).query(`
    WITH org AS (
      SELECT DISTINCT ON (1) ${P("u.phone")} AS phone, g.id, g.name, g.approval_status, g.created_at, v.contact_name, (v.organization_id IS NOT NULL) AS details,
        (SELECT COUNT(*)::int FROM events e WHERE e.organization_id = g.id) AS events,
        EXISTS (SELECT 1 FROM events e WHERE e.organization_id = g.id AND e.lifecycle_status <> 'DRAFT') AS onsale,
        EXISTS (SELECT 1 FROM market_orders o WHERE o.organization_id = g.id AND o.kind = 'TICKET' AND NOT o.is_test) AS sold
      FROM organizations g JOIN users u ON u.id = g.created_by LEFT JOIN organiser_verifications v ON v.organization_id = g.id
      WHERE u.phone IS NOT NULL AND g.id <> $1 ORDER BY 1, g.created_at DESC),
    con AS (SELECT ${P("phone")} AS phone, MAX(name) AS name, (ARRAY_AGG(source ORDER BY first_at))[1] AS source, BOOL_OR(source = 'Login') AS login, MIN(first_at) AS first_at, MAX(last_at) AS last_at FROM wa_contacts WHERE category = 'ORGANISER' GROUP BY 1),
    staff AS (SELECT DISTINCT ${P("phone")} AS phone FROM organiser_team),
    keys AS (SELECT phone FROM org UNION SELECT phone FROM organiser_leads UNION SELECT phone FROM con WHERE phone NOT IN (SELECT phone FROM staff))
    SELECT k.phone, org.id AS org_id, org.name AS brand, org.approval_status, org.details, org.events, org.onsale, org.sold, org.contact_name, org.created_at,
      con.name AS wa_name, con.source, con.login, con.first_at, con.last_at, l.name AS typed_name, l.city, l.status, l.note, TO_CHAR(l.next_on,'YYYY-MM-DD') AS next_on, l.calls, l.called_at, l.created_at AS lead_at, l.updated_at,
      EXISTS (SELECT 1 FROM users u WHERE u.phone IS NOT NULL AND ${P("u.phone")} = k.phone) AS has_user
    FROM keys k LEFT JOIN org ON org.phone = k.phone LEFT JOIN con ON con.phone = k.phone LEFT JOIN organiser_leads l ON l.phone = k.phone
    WHERE LENGTH(k.phone) BETWEEN 10 AND 15 ORDER BY COALESCE(con.last_at, org.created_at, l.created_at) DESC LIMIT 5000`, [HOUSE_ORG_ID]);
  return r.rows.map((x) => ({
    phone: String(x.phone), brand: String(x.brand ?? ""), orgId: x.org_id ? String(x.org_id) : null, name: String(x.typed_name || x.contact_name || (x.wa_name === x.brand ? "" : x.wa_name) || ""), city: String(x.city ?? ""), source: String(x.source || (x.org_id ? "Organiser account" : "Added by hand")),
    step: x.sold ? 7 : x.onsale ? 6 : x.approval_status === "APPROVED" ? 5 : x.details ? 4 : x.events ? 3 : x.org_id ? 2 : x.login || x.has_user ? 1 : 0,
    status: (x.status ?? "NOT_SPOKEN") as LeadStatus, note: String(x.note ?? ""), nextOn: String(x.next_on ?? ""), calls: Number(x.calls ?? 0), calledAt: iso(x.called_at),
    first: iso(x.first_at ?? x.lead_at ?? x.created_at)!, last: iso(x.last_at ?? x.created_at ?? x.lead_at)!, updatedAt: iso(x.updated_at)
  }));
}

/** Saves what the owner typed. `called` counts one more call. */
export async function saveLead(raw: Record<string, unknown>, actor: Actor): Promise<void> {
  const phone = leadPhone(raw.phone), status = String(raw.status ?? "NOT_SPOKEN") as LeadStatus, nextOn = String(raw.nextOn ?? "").trim(), called = raw.called === true, text = (x: unknown, n: number) => String(x ?? "").trim().slice(0, n);
  if (!/^\d{10,15}$/.test(phone) || (phone.startsWith("91") && phone.length === 12 && !/^91[6-9]/.test(phone))) throw new Error("Please type a correct mobile number.");
  if (!LEAD_STATUS.includes(status)) throw new Error("Please choose a status.");
  if (nextOn && (!/^\d{4}-\d{2}-\d{2}$/.test(nextOn) || new Date(`${nextOn}T00:00:00Z`).toISOString().slice(0, 10) !== nextOn)) throw new Error("Please choose a correct day.");
  const pool = await db();
  if (raw.add === true) {
    if ((await listLeads()).some((l) => l.phone === phone)) throw new Error("This number is already in the list. Search for it.");
    await saveContact(phone, "ORGANISER", text(raw.name, 80), "Added by hand");
  }
  await pool.query(`INSERT INTO organiser_leads (phone, name, city, status, note, next_on, calls, called_at, updated_at, updated_by) VALUES ($1,$2,$3,$4,$5,$6,$7,CASE WHEN $7 = 1 THEN NOW() END,NOW(),$8)
    ON CONFLICT (phone) DO UPDATE SET name = $2, city = $3, status = $4, note = $5, next_on = $6, calls = organiser_leads.calls + $7, called_at = COALESCE(EXCLUDED.called_at, organiser_leads.called_at), updated_at = NOW(), updated_by = $8`,
  [phone, text(raw.name, 80), text(raw.city, 60), status, text(raw.note, 1000), nextOn || null, called ? 1 : 0, actor.id]);
  await recordAuditLog({ actorUserId: actor.id, actorEmail: actor.email, actorRole: actor.role, action: "ORGANISER_LEAD_SAVED", targetType: "organiser_lead", targetId: phone.slice(-4), afterJson: { status, called } });
}

// ---------- what organisers do in their account ----------
/** Never throws and never keeps an organiser waiting for long: a lost line is better than a broken page. */
export async function noteStep(orgId: string | null, userId: string, kind: "open" | "did" | "error", what: string): Promise<void> {
  if (orgId === HOUSE_ORG_ID) return;
  try { await (await db()).query("INSERT INTO organiser_activity (organization_id, user_id, kind, what) VALUES ($1,$2,$3,$4)", [orgId, userId, kind, what.replace(/\d{5,}/g, "…").slice(0, 160)]); } catch (e) { console.error("[organiser steps]", e instanceof Error ? e.message : e); }
}
export async function tidyActivity(): Promise<void> { await (await db()).query("DELETE FROM organiser_activity WHERE at < NOW() - INTERVAL '180 days'"); }
export interface StepLine { at: string; kind: "open" | "did" | "error"; what: string }
/** One organiser's own steps, newest first: his brand's team and his login before he had a brand. */
export async function leadStory(phoneRaw: string): Promise<StepLine[]> {
  const r = await (await db()).query(`SELECT a.at, a.kind, a.what FROM organiser_activity a WHERE a.user_id IN (SELECT id FROM users WHERE phone IS NOT NULL AND ${P("phone")} = $1)
    OR a.organization_id IN (SELECT g.id FROM organizations g JOIN users u ON u.id = g.created_by WHERE u.phone IS NOT NULL AND ${P("u.phone")} = $1) ORDER BY a.at DESC, a.id DESC LIMIT 100`, [leadPhone(phoneRaw)]);
  return r.rows.map((x) => ({ at: iso(x.at)!, kind: x.kind, what: String(x.what) }));
}
const DAYS: Record<Period, [number, number]> = { today: [0, 0], yesterday: [1, 1], week: [6, 0], month: [29, 0] };
export interface OrganiserBehaviour {
  /** partner.nightlifez.com before the login. null: the counter could not be read */
  site: { visitors: number; seconds: number | null; quick: number; measured: number; deep: number; asked: number; from: { name: string; visitors: number; asked: number }[]; cities: { name: string; visitors: number }[]; phones: { name: string; visitors: number }[]; taps: { name: string; count: number }[] } | null;
  /** how many organisers reached each step, of all time */
  reached: { name: string; people: number }[];
  active: number; opens: { name: string; people: number; times: number }[]; did: { name: string; people: number; times: number }[]; errors: { name: string; people: number; times: number }[];
}
export async function organiserBehaviour(period: Period, leads: Lead[]): Promise<OrganiserBehaviour> {
  const [a, b] = DAYS[period], pool = await db(), when = "(at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN (NOW() AT TIME ZONE 'Asia/Kolkata')::date - $1::int AND (NOW() AT TIME ZONE 'Asia/Kolkata')::date - $2::int";
  const [rows, active, d] = await Promise.all([
    pool.query(`SELECT kind, what, COUNT(DISTINCT COALESCE(organization_id, user_id))::int AS people, COUNT(*)::int AS times FROM organiser_activity WHERE ${when} GROUP BY 1, 2 ORDER BY 3 DESC, 4 DESC LIMIT 200`, [a, b]),
    pool.query(`SELECT COUNT(DISTINCT COALESCE(organization_id, user_id))::int AS n FROM organiser_activity WHERE ${when}`, [a, b]),
    getInsights(period, "partner.nightlifez.com").catch((e) => { console.error("[organiser site]", e instanceof Error ? e.message : e); return null; })
  ]);
  const of = (k: string) => rows.rows.filter((r) => r.kind === k).map((r) => ({ name: String(r.what), people: r.people as number, times: r.times as number }));
  return {
    site: d ? { visitors: d.steps.visitors, seconds: d.quality.seconds, quick: d.quality.quick, measured: d.quality.measured, deep: d.quality.deep, asked: d.steps.form, from: d.groups.ad.map((g) => ({ name: g.name, visitors: g.visitors, asked: g.form })), cities: d.cities, phones: d.phones, taps: d.behaviour.taps.map((t) => ({ name: t.name, count: t.count })) } : null,
    reached: STEPS.map((name, i) => ({ name: i ? name : "All leads", people: leads.filter((l) => l.step >= i).length })), active: active.rows[0].n as number, opens: of("open"), did: of("did"), errors: of("error")
  };
}

// ---------- the copy in Google Sheets ----------
const read = async (key: string) => String((await (await db()).query("SELECT value FROM market_settings WHERE key = $1", [key])).rows[0]?.value ?? "");
const write = async (key: string, value: string) => { await (await db()).query("INSERT INTO market_settings (key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value = $2", [key, value]); };
const SHEET_URL = /^https:\/\/script\.google\.com\/macros\/s\/[\w-]{20,200}\/exec$/;
export interface SheetState { url: string; key: string; at: string; error: string }
export async function sheetState(): Promise<SheetState> {
  // the first caller makes the key, everybody after that reads the same one
  await (await db()).query("INSERT INTO market_settings (key, value) VALUES ('org_sheet_key', $1) ON CONFLICT (key) DO NOTHING", [crypto.randomBytes(24).toString("hex")]);
  const [url, key, at, error] = await Promise.all(["org_sheet_url", "org_sheet_key", "org_sheet_at", "org_sheet_error"].map(read)); return { url: url!, key: key!, at: at!, error: error! };
}
export async function saveSheet(url: string, actor: Actor): Promise<void> {
  const u = url.trim(); if (u && !SHEET_URL.test(u)) throw new Error("Please paste the web app link. It starts with https://script.google.com/macros/s/ and ends with /exec.");
  await write("org_sheet_url", u); await write("org_sheet_hash", ""); await write("org_sheet_error", "");
  await recordAuditLog({ actorUserId: actor.id, actorEmail: actor.email, actorRole: actor.role, action: "ORGANISER_SHEET_SET", targetType: "market_setting", targetId: "org_sheet_url", afterJson: { on: Boolean(u) } });
}
const istTime = (s: string | null) => (s ? new Date(new Date(s).getTime() + 330 * 6e4).toISOString().slice(0, 16).replace("T", " ") : "");
export const SHEET_HEAD = ["Phone", "Name", "Brand", "City", "Status", "Reached", "Note", "Call again on", "Calls", "Last call", "Came from", "First seen", "Last seen"];
/** A cell that starts like a formula becomes plain text. */
const cell = (x: string | number) => (typeof x === "string" && /^[=+\-@\t\r]/.test(x) ? `'${x}` : x);
export const sheetRows = (l: Lead[]) => l.map((x) => [x.phone, x.name, x.brand, x.city, STATUS_NAME[x.status], STEPS[x.step]!, x.note, x.nextOn, x.calls, istTime(x.calledAt), x.source, istTime(x.first), istTime(x.last)].map(cell));
/** Writes the whole list when something changed. A fault is kept for the owner to see and never stops his work. */
export async function sendToSheet(leads?: Lead[]): Promise<"off" | "same" | "ok" | "error"> {
  const { url, key } = await sheetState(); if (!SHEET_URL.test(url)) return "off";
  const rows = sheetRows(leads ?? (await listLeads())), hash = crypto.createHash("sha256").update(JSON.stringify(rows)).digest("hex"); if (hash === (await read("org_sheet_hash"))) return "same";
  try {
    const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key, head: SHEET_HEAD, rows }), signal: AbortSignal.timeout(15_000) }), t = await r.text();
    let j: { ok?: boolean; error?: string } = {}; try { j = JSON.parse(t) as typeof j; } catch { /* Google sent a login page */ }
    if (!j.ok) throw new Error(j.error === "key" ? "The key in the script is not the one shown here. Copy the script again." : "Google did not accept it. Check that the web app is open to “Anyone”.");
    await write("org_sheet_hash", hash); await write("org_sheet_at", new Date().toISOString()); await write("org_sheet_error", ""); return "ok";
  } catch (e) { const m = e instanceof Error && !/abort|timeout|fetch/i.test(e.name + e.message) ? e.message : "Google did not answer. We try again every hour."; await write("org_sheet_error", m.slice(0, 200)); console.error("[organiser sheet]", m); return "error"; }
}
/** Hourly: new organisers from WhatsApp and logins reach the Sheet without anybody opening the admin page. */
export async function leadSweep() { await tidyActivity(); return sendToSheet(); }
export async function freshLeads(): Promise<Lead[]> { await syncContacts().catch((e) => console.error("[contacts]", e instanceof Error ? e.message : e)); return listLeads(); }
