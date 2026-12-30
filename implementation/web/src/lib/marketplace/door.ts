import crypto from "node:crypto";
import { PICKUP_Q, readExtras } from "./events.ts";
import { db, tx, type Actor } from "./organisers.ts";

/** One line of the guest list: a paid order, or a guest the organiser added himself. Never a phone number. */
export interface Guest { ref: string; kind: "ticket" | "list"; name: string; type: string; people: number; inside: number; note: string; code: string; /** still to pay at the door */ due: number; pickup: string; /** last day the pass works, or empty */ until: string }
export interface DoorView { event: { id: string; title: string; when: string; place: string; status: string; /** the pass works once on every day */ daily: boolean }; guests: Guest[]; people: number; inside: number; log: { at: string; guest: string; people: number; by: string }[] }

const TODAY = "(at AT TIME ZONE 'Asia/Kolkata')::date = (NOW() AT TIME ZONE 'Asia/Kolkata')::date";
/** The last day a membership works, Indian date. */
const lastDay = (paidAt: string | Date, days: number) => new Date(new Date(paidAt).getTime() + 330 * 6e4 + days * 864e5).toISOString().slice(0, 10);
async function ownEvent(orgId: string, eventId: string) {
  const e = (await (await db()).query("SELECT id, title, date_label, venue_name, lifecycle_status, extra_json FROM events WHERE id = $1 AND organization_id = $2", [eventId, orgId])).rows[0];
  if (!e) throw new Error("Event not found.");
  return e;
}
export async function getDoor(orgId: string, eventId: string): Promise<DoorView> {
  const e = await ownEvent(orgId, eventId), pool = await db();
  const daily = readExtras(e.extra_json).daily;
  const [o, g, l, t] = await Promise.all([
    pool.query("SELECT (SELECT string_agg(COALESCE(p.name,'a companion'), ', ') FROM mate_gifts x LEFT JOIN mate_people p ON p.user_id = x.to_id WHERE x.code = o.code) AS companion, o.code, o.buyer, o.type_name, o.qty, o.admits, o.checked_in, o.is_test, o.answers_json, o.paid_at, COALESCE(k.rest_inr,0) AS rest, k.valid_days FROM market_orders o LEFT JOIN ticket_tiers k ON k.id = 'tier_' || o.event_id || '_' || o.type_id WHERE o.event_id = $1 AND o.organization_id = $2 AND o.refund_state = 'NONE' ORDER BY LOWER(o.buyer), o.code", [eventId, orgId]),
    pool.query("SELECT id, name, people, note, checked_in FROM organiser_guests WHERE event_id = $1 AND organization_id = $2 ORDER BY LOWER(name)", [eventId, orgId]),
    pool.query("SELECT at, guest, people, by_name FROM market_checkins WHERE event_id = $1 AND organization_id = $2 ORDER BY at DESC LIMIT 30", [eventId, orgId]),
    daily ? pool.query(`SELECT ref, SUM(people)::int AS n FROM market_checkins WHERE event_id = $1 AND organization_id = $2 AND ${TODAY} GROUP BY ref`, [eventId, orgId]) : null
  ]);
  const today = new Map((t?.rows ?? []).map((r) => [String(r.ref), r.n as number])), inside = (ref: string, all: number) => (daily ? Math.max(0, today.get(ref) ?? 0) : all);
  const guests: Guest[] = [
    ...o.rows.map((r) => ({ ref: String(r.code), kind: "ticket" as const, name: String(r.buyer), type: String(r.type_name ?? "Entry pass"), people: r.qty * r.admits, inside: inside(String(r.code), r.checked_in), due: r.rest * r.qty, until: r.valid_days ? lastDay(r.paid_at, r.valid_days) : "", pickup: ((r.answers_json ?? []) as { q: string; a: string }[]).find((a) => a.q === PICKUP_Q)?.a ?? "", note: [r.is_test ? "Test order" : "", r.companion ? `Also for ${r.companion}, may come alone` : "", ...((r.answers_json ?? []) as { q: string; a: string }[]).filter((a) => a.q !== PICKUP_Q).map((a) => `${a.q}: ${a.a}`)].filter(Boolean).join(" · "), code: String(r.code) })),
    ...g.rows.map((r) => ({ ref: String(r.id), kind: "list" as const, name: String(r.name), type: "Guest list", people: r.people as number, inside: inside(String(r.id), r.checked_in), note: String(r.note), code: "", due: 0, pickup: "", until: "" }))
  ].sort((a, b) => a.name.localeCompare(b.name));
  return { event: { id: String(e.id), title: String(e.title), when: String(e.date_label), place: String(e.venue_name), status: String(e.lifecycle_status), daily }, guests, people: guests.reduce((a, x) => a + x.people, 0), inside: guests.reduce((a, x) => a + x.inside, 0), log: l.rows.map((r) => ({ at: new Date(r.at).toISOString(), guest: String(r.guest), people: r.people as number, by: String(r.by_name) })) };
}

/** What a scanner reads: our pass link, a pass number, or an order code typed by hand. */
export function readCode(raw: string): { pass?: string; code?: string; guest?: string } | null {
  const t = raw.trim(), link = /\/v\/([^/?#\s]+)/.exec(t)?.[1], id = (link ? decodeURIComponent(link) : t).split(".")[0]!.toUpperCase();
  if (/^NLZ-[A-Z0-9-]{1,40}$/.test(id)) return { pass: id };
  if (/^NZ[A-Z2-9]{5}$/.test(id)) return { code: id };
  if (/^gl_[0-9a-f]{12}$/.test(t)) return { guest: t };
  return null;
}
export type CheckResult = { ok: true; name: string; type: string; people: number; inside: number; now: number; /** money to take at the door */ due: number } | { ok: false; reason: "unknown" | "other" | "used" | "refunded" | "over"; text: string; name?: string };

/** Lets people in. Two phones at two doors can never let the same ticket in twice. */
export async function checkIn(orgId: string, eventId: string, raw: string, people: number | null, actor: Actor & { name: string }): Promise<CheckResult> {
  const daily = readExtras((await ownEvent(orgId, eventId)).extra_json).daily, c = readCode(raw);
  if (!c) return { ok: false, reason: "unknown", text: "This is not a NIGHTLIFEZ ticket." };
  return tx(async (q): Promise<CheckResult> => {
    const r = c.guest
      ? (await q.query("SELECT id AS ref, name, 'Guest list' AS type, people, checked_in, event_id, organization_id, 'NONE' AS refund_state, 0 AS due, NULL AS valid_days, created_at AS paid_at FROM organiser_guests WHERE id = $1 FOR UPDATE", [c.guest])).rows[0]
      : (await q.query(`SELECT code AS ref, buyer AS name, COALESCE(type_name,'Entry pass') AS type, qty * admits AS people, checked_in, event_id, organization_id, refund_state, qty * COALESCE((SELECT k.rest_inr FROM ticket_tiers k WHERE k.id = 'tier_' || market_orders.event_id || '_' || market_orders.type_id),0) AS due, (SELECT k.valid_days FROM ticket_tiers k WHERE k.id = 'tier_' || market_orders.event_id || '_' || market_orders.type_id) AS valid_days, paid_at FROM market_orders WHERE ${c.pass ? "UPPER(pass_id)" : "code"} = $1 FOR UPDATE`, [c.pass ?? c.code])).rows[0];
    if (!r || r.organization_id !== orgId) return { ok: false, reason: "unknown", text: "We don't find this ticket for your events. If they paid just now, tap Refresh and try again." };
    if (r.event_id !== eventId) return { ok: false, reason: "other", text: "This ticket is for another event of yours.", name: String(r.name) };
    if (r.refund_state !== "NONE") return { ok: false, reason: "refunded", text: "This ticket is cancelled and refunded.", name: String(r.name) };
    if (r.valid_days && lastDay(r.paid_at, r.valid_days) < new Date(Date.now() + 330 * 6e4).toISOString().slice(0, 10)) return { ok: false, reason: "over", text: `This membership ended on ${lastDay(r.paid_at, r.valid_days).split("-").reverse().join("/")}.`, name: String(r.name) };
    const had = daily ? Math.max(0, (await q.query(`SELECT COALESCE(SUM(people),0)::int AS n FROM market_checkins WHERE ref = $1 AND event_id = $2 AND ${TODAY}`, [r.ref, eventId])).rows[0].n) : (r.checked_in as number), left = r.people - had, first = r.checked_in === 0;
    if (left <= 0) return { ok: false, reason: "used", text: `${daily ? "Already inside today." : "Already inside."} This ticket is for ${r.people} ${r.people === 1 ? "person" : "people"}.`, name: String(r.name) };
    const n = Math.min(left, Math.max(1, Math.trunc(people ?? left)));
    await q.query(c.guest ? "UPDATE organiser_guests SET checked_in = LEAST(people, checked_in + $2) WHERE id = $1" : "UPDATE market_orders SET checked_in = LEAST(qty * admits, checked_in + $2) WHERE code = $1", [r.ref, n]);
    await q.query("INSERT INTO market_checkins (id, organization_id, event_id, ref, guest, people, by_user, by_name) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)", [`in_${crypto.randomUUID()}`, orgId, eventId, r.ref, r.name, n, actor.id, actor.name]);
    return { ok: true, name: String(r.name), type: String(r.type), people: r.people, inside: had + n, now: n, due: first ? r.due : 0 };
  });
}
export async function undoCheckIn(orgId: string, eventId: string, ref: string, actor: Actor & { name: string }): Promise<void> {
  const daily = readExtras((await ownEvent(orgId, eventId)).extra_json).daily;
  await tx(async (q) => {
    const list = ref.startsWith("gl_"), r = (await q.query(list ? "SELECT name, checked_in FROM organiser_guests WHERE id = $1 AND event_id = $2 AND organization_id = $3 FOR UPDATE" : "SELECT buyer AS name, checked_in FROM market_orders WHERE code = $1 AND event_id = $2 AND organization_id = $3 FOR UPDATE", [ref, eventId, orgId])).rows[0];
    const days = daily ? (await q.query(`SELECT COALESCE(SUM(people) FILTER (WHERE ${TODAY}),0)::int AS now, COALESCE(SUM(people) FILTER (WHERE NOT ${TODAY}),0)::int AS before FROM market_checkins WHERE ref = $1 AND event_id = $2`, [ref, eventId])).rows[0] as { now: number; before: number } : null;
    if (days ? days.now <= 0 : !r?.checked_in) throw new Error("Nobody of this ticket is inside.");
    if (!days?.before) await q.query(list ? "UPDATE organiser_guests SET checked_in = 0 WHERE id = $1" : "UPDATE market_orders SET checked_in = 0 WHERE code = $1", [ref]);
    await q.query("INSERT INTO market_checkins (id, organization_id, event_id, ref, guest, people, by_user, by_name) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)", [`in_${crypto.randomUUID()}`, orgId, eventId, ref, r.name, -(days?.now ?? r.checked_in), actor.id, actor.name]);
  });
}
export async function addGuest(orgId: string, eventId: string, raw: Record<string, unknown>, actor: Actor): Promise<void> {
  const e = await ownEvent(orgId, eventId), name = String(raw.name ?? "").trim().slice(0, 60), people = Number(raw.people);
  if (e.lifecycle_status === "CANCELLED") throw new Error("This event is cancelled.");
  if (name.length < 2) throw new Error("Please type the guest's name.");
  if (!Number.isInteger(people) || people < 1 || people > 20) throw new Error("Please choose 1 to 20 people.");
  const pool = await db();
  if ((await pool.query("SELECT COUNT(*)::int AS n FROM organiser_guests WHERE event_id = $1", [eventId])).rows[0].n >= 1000) throw new Error("1,000 guests are the most for one event.");
  await pool.query("INSERT INTO organiser_guests (id, organization_id, event_id, name, people, note, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7)", [`gl_${crypto.randomBytes(6).toString("hex")}`, orgId, eventId, name, people, String(raw.note ?? "").trim().slice(0, 80), actor.id]);
}
export async function removeGuest(orgId: string, eventId: string, id: string): Promise<void> {
  const r = await (await db()).query("DELETE FROM organiser_guests WHERE id = $1 AND event_id = $2 AND organization_id = $3 AND checked_in = 0", [id, eventId, orgId]);
  if (!r.rowCount) throw new Error("This guest is already inside, or not on the list.");
}

/** Many guests at once: one per line, copied from a form, a sheet or WhatsApp. "Name", "Name, 2" or "Name, 2, note". */
export function readGuestLines(text: string): { name: string; people: number; note: string }[] {
  return text.split(/\r?\n/).map((l) => l.replace(/^\s*(\d+[.)]|[-*•])\s*/, "").trim()).filter(Boolean).map((l) => {
    const [name = "", ...rest] = l.split(/\t|,|;/).map((x) => x.trim()), n = rest.findIndex((x) => /^\d{1,2}$/.test(x)), people = n >= 0 ? Math.min(20, Math.max(1, Number(rest[n]))) : 1;
    return { name: name.slice(0, 60), people, note: rest.filter((x, i) => i !== n && x && !/^\+?\d[\d\s-]{7,}$/.test(x)).join(", ").slice(0, 80) }; // phone numbers are not kept
  }).filter((g) => g.name.length > 1);
}
export async function importGuests(orgId: string, eventId: string, text: unknown, actor: Actor): Promise<number> {
  const e = await ownEvent(orgId, eventId), l = readGuestLines(String(text ?? "").slice(0, 60_000));
  if (e.lifecycle_status === "CANCELLED") throw new Error("This event is cancelled.");
  if (!l.length) throw new Error("Please paste at least one name, one per line.");
  if (l.length > 500) throw new Error("500 names are the most at one time.");
  const pool = await db();
  if ((await pool.query("SELECT COUNT(*)::int AS n FROM organiser_guests WHERE event_id = $1", [eventId])).rows[0].n + l.length > 1000) throw new Error("1,000 guests are the most for one event.");
  await pool.query("INSERT INTO organiser_guests (id, organization_id, event_id, name, people, note, created_by) SELECT x.id, $1, $2, x.name, x.people, x.note, $3 FROM jsonb_to_recordset($4::jsonb) AS x(id TEXT, name TEXT, people INT, note TEXT)", [orgId, eventId, actor.id, JSON.stringify(l.map((g) => ({ id: `gl_${crypto.randomBytes(6).toString("hex")}`, ...g })))]);
  return l.length;
}
/** The page behind a guest's own pass link. Shows only his line, for an event that is still open. */
export async function guestPass(id: string): Promise<{ name: string; people: number; event: string; when: string; place: string; address: string; photo: string; organiser: string } | null> {
  if (!/^gl_[0-9a-f]{12}$/.test(id)) return null;
  const r = (await (await db()).query("SELECT g.name, g.people, e.title, e.date_label, e.venue_name, e.artwork_url, e.organizer_name, e.extra_json, v.address FROM organiser_guests g JOIN events e ON e.id = g.event_id JOIN venues v ON v.slug = e.venue_slug WHERE g.id = $1 AND e.lifecycle_status <> 'CANCELLED' AND e.ends_at > NOW() - INTERVAL '1 day'", [id])).rows[0];
  if (!r) return null; const x = readExtras(r.extra_json);
  return { name: String(r.name), people: r.people, event: String(r.title), when: String(r.date_label), place: String(r.venue_name), address: x.hideAddress && x.secretAddress ? x.secretAddress : String(r.address), photo: String(r.artwork_url ?? ""), organiser: String(r.organizer_name) };
}
