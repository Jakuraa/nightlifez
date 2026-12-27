import { callBot } from "./bridge.ts";
import { HOUSE_ORG_ID } from "./config.ts";
import { db } from "./organisers.ts";

export type Category = "ORGANISER" | "TEAM" | "GUEST";
export interface Contact { phone: string; category: Category; name: string; source: string; first: string; last: string }
/** One WhatsApp number can be in two groups: an organiser may also buy tickets. Each group keeps its own row. */
export async function saveContact(phone: string, category: Category, name = "", source = ""): Promise<void> {
  const p = phone.replace(/\D/g, ""); if (!/^\d{10,15}$/.test(p)) return;
  await (await db()).query("INSERT INTO wa_contacts (phone, category, name, source) VALUES ($1,$2,$3,$4) ON CONFLICT (phone, category) DO UPDATE SET last_at = NOW(), name = CASE WHEN EXCLUDED.name <> '' THEN EXCLUDED.name ELSE wa_contacts.name END", [p, category, name.slice(0, 80), source.slice(0, 60)]);
}
/** Fills the book from what we already have: accounts, teams, paid orders and WhatsApp chats. Safe to run any number of times. */
export async function syncContacts(): Promise<number> {
  const pool = await db(), D = "regexp_replace(%, '\\D', '', 'g')", d = (c: string) => D.replace("%", c); let n = 0;
  const put = async (sql: string, args: unknown[] = []) => { n += (await pool.query(`INSERT INTO wa_contacts (phone, category, name, source, first_at, last_at) ${sql} ON CONFLICT (phone, category) DO UPDATE SET last_at = GREATEST(wa_contacts.last_at, EXCLUDED.last_at), first_at = LEAST(wa_contacts.first_at, EXCLUDED.first_at), name = CASE WHEN EXCLUDED.name <> '' THEN EXCLUDED.name ELSE wa_contacts.name END`, args)).rowCount ?? 0; };
  await put(`SELECT DISTINCT ON (1) ${d("u.phone")}, 'ORGANISER', g.name, 'Organiser account', g.created_at, g.created_at FROM organizations g JOIN users u ON u.id = g.created_by WHERE u.phone IS NOT NULL AND g.id <> $1 ORDER BY 1, g.created_at DESC`, [HOUSE_ORG_ID]);
  await put(`SELECT DISTINCT ON (1) ${d("t.phone")}, 'TEAM', t.name, 'Organiser team', t.created_at, COALESCE(t.last_seen_at, t.created_at) FROM organiser_team t ORDER BY 1, t.created_at DESC`);
  await put(`SELECT DISTINCT ON (1) ${d("o.phone")}, 'GUEST', o.buyer, 'Bought a ticket', o.paid_at, o.paid_at FROM market_orders o WHERE o.phone IS NOT NULL AND o.kind = 'TICKET' AND NOT o.is_test AND LENGTH(${d("o.phone")}) BETWEEN 10 AND 15 ORDER BY 1, o.paid_at DESC`);
  const leads = await callBot<{ wa: string; name?: string; first: number; lastAt: number; ad?: string; org?: number }[]>("__leads", "leads").catch(() => []);
  const l = leads.filter((x) => /^\d{10,15}$/.test(x.wa)).slice(0, 20_000);
  if (l.length) await put("SELECT * FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::timestamptz[], $6::timestamptz[])", [l.map((x) => x.wa), l.map((x) => (x.org ? "ORGANISER" : "GUEST")), l.map((x) => (x.name ?? "").slice(0, 80)), l.map((x) => (x.ad || "WhatsApp chat").slice(0, 60)), l.map((x) => new Date((x.first || x.lastAt) * 1000)), l.map((x) => new Date(x.lastAt * 1000))]);
  return n;
}
export async function listContacts(): Promise<Contact[]> {
  return (await (await db()).query("SELECT * FROM wa_contacts ORDER BY last_at DESC LIMIT 20000")).rows.map((r) => ({ phone: String(r.phone), category: r.category as Category, name: String(r.name), source: String(r.source), first: new Date(r.first_at).toISOString(), last: new Date(r.last_at).toISOString() }));
}
