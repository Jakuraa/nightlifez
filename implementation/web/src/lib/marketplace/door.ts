import crypto from "node:crypto";
import { db, tx, type Actor } from "./organisers.ts";

/** One line of the guest list: a paid order, or a guest the organiser added himself. Never a phone number. */
export interface Guest { ref: string; kind: "ticket" | "list"; name: string; type: string; people: number; inside: number; note: string; code: string }
export interface DoorView { event: { id: string; title: string; when: string; place: string; status: string }; guests: Guest[]; people: number; inside: number; log: { at: string; guest: string; people: number; by: string }[] }

async function ownEvent(orgId: string, eventId: string) {
  const e = (await (await db()).query("SELECT id, title, date_label, venue_name, lifecycle_status FROM events WHERE id = $1 AND organization_id = $2", [eventId, orgId])).rows[0];
  if (!e) throw new Error("Event not found.");
  return e;
}
export async function getDoor(orgId: string, eventId: string): Promise<DoorView> {
  const e = await ownEvent(orgId, eventId), pool = await db();
  const [o, g, l] = await Promise.all([
    pool.query("SELECT code, buyer, type_name, qty, admits, checked_in, is_test, answers_json FROM market_orders WHERE event_id = $1 AND organization_id = $2 AND refund_state = 'NONE' ORDER BY LOWER(buyer), code", [eventId, orgId]),
    pool.query("SELECT id, name, people, note, checked_in FROM organiser_guests WHERE event_id = $1 AND organization_id = $2 ORDER BY LOWER(name)", [eventId, orgId]),
    pool.query("SELECT at, guest, people, by_name FROM market_checkins WHERE event_id = $1 AND organization_id = $2 ORDER BY at DESC LIMIT 30", [eventId, orgId])
  ]);
  const guests: Guest[] = [
    ...o.rows.map((r) => ({ ref: String(r.code), kind: "ticket" as const, name: String(r.buyer), type: String(r.type_name ?? "Entry pass"), people: r.qty * r.admits, inside: r.checked_in as number, note: [r.is_test ? "Test order" : "", ...((r.answers_json ?? []) as { q: string; a: string }[]).map((a) => `${a.q}: ${a.a}`)].filter(Boolean).join(" · "), code: String(r.code) })),
    ...g.rows.map((r) => ({ ref: String(r.id), kind: "list" as const, name: String(r.name), type: "Guest list", people: r.people as number, inside: r.checked_in as number, note: String(r.note), code: "" }))
  ].sort((a, b) => a.name.localeCompare(b.name));
  return { event: { id: String(e.id), title: String(e.title), when: String(e.date_label), place: String(e.venue_name), status: String(e.lifecycle_status) }, guests, people: guests.reduce((a, x) => a + x.people, 0), inside: guests.reduce((a, x) => a + x.inside, 0), log: l.rows.map((r) => ({ at: new Date(r.at).toISOString(), guest: String(r.guest), people: r.people as number, by: String(r.by_name) })) };
}

/** What a scanner reads: our pass link, a pass number, or an order code typed by hand. */
export function readCode(raw: string): { pass?: string; code?: string; guest?: string } | null {
  const t = raw.trim(), link = /\/v\/([^/?#\s]+)/.exec(t)?.[1], id = (link ? decodeURIComponent(link) : t).split(".")[0]!.toUpperCase();
  if (/^NLZ-[A-Z0-9-]{1,40}$/.test(id)) return { pass: id };
  if (/^NZ[A-Z2-9]{5}$/.test(id)) return { code: id };
  if (/^gl_[0-9a-f]{12}$/.test(t)) return { guest: t };
  return null;
}
export type CheckResult = { ok: true; name: string; type: string; people: number; inside: number; now: number } | { ok: false; reason: "unknown" | "other" | "used" | "refunded"; text: string; name?: string };

/** Lets people in. Two phones at two doors can never let the same ticket in twice. */
export async function checkIn(orgId: string, eventId: string, raw: string, people: number | null, actor: Actor & { name: string }): Promise<CheckResult> {
  await ownEvent(orgId, eventId);
  const c = readCode(raw);
  if (!c) return { ok: false, reason: "unknown", text: "This is not a NIGHTLIFEZ ticket." };
  return tx(async (q): Promise<CheckResult> => {
    const r = c.guest
      ? (await q.query("SELECT id AS ref, name, 'Guest list' AS type, people, checked_in, event_id, organization_id, 'NONE' AS refund_state FROM organiser_guests WHERE id = $1 FOR UPDATE", [c.guest])).rows[0]
      : (await q.query(`SELECT code AS ref, buyer AS name, COALESCE(type_name,'Entry pass') AS type, qty * admits AS people, checked_in, event_id, organization_id, refund_state FROM market_orders WHERE ${c.pass ? "UPPER(pass_id)" : "code"} = $1 FOR UPDATE`, [c.pass ?? c.code])).rows[0];
    if (!r || r.organization_id !== orgId) return { ok: false, reason: "unknown", text: "We don't find this ticket for your events. If they paid just now, tap Refresh and try again." };
    if (r.event_id !== eventId) return { ok: false, reason: "other", text: "This ticket is for another event of yours.", name: String(r.name) };
    if (r.refund_state !== "NONE") return { ok: false, reason: "refunded", text: "This ticket is cancelled and refunded.", name: String(r.name) };
    const left = r.people - r.checked_in;
    if (left <= 0) return { ok: false, reason: "used", text: `Already inside. This ticket is for ${r.people} ${r.people === 1 ? "person" : "people"}.`, name: String(r.name) };
    const n = Math.min(left, Math.max(1, Math.trunc(people ?? left)));
    await q.query(c.guest ? "UPDATE organiser_guests SET checked_in = checked_in + $2 WHERE id = $1" : "UPDATE market_orders SET checked_in = checked_in + $2 WHERE code = $1", [r.ref, n]);
    await q.query("INSERT INTO market_checkins (id, organization_id, event_id, ref, guest, people, by_user, by_name) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)", [`in_${crypto.randomUUID()}`, orgId, eventId, r.ref, r.name, n, actor.id, actor.name]);
    return { ok: true, name: String(r.name), type: String(r.type), people: r.people, inside: r.checked_in + n, now: n };
  });
}
export async function undoCheckIn(orgId: string, eventId: string, ref: string, actor: Actor & { name: string }): Promise<void> {
  await ownEvent(orgId, eventId);
  await tx(async (q) => {
    const list = ref.startsWith("gl_"), r = (await q.query(list ? "SELECT name, checked_in FROM organiser_guests WHERE id = $1 AND event_id = $2 AND organization_id = $3 FOR UPDATE" : "SELECT buyer AS name, checked_in FROM market_orders WHERE code = $1 AND event_id = $2 AND organization_id = $3 FOR UPDATE", [ref, eventId, orgId])).rows[0];
    if (!r?.checked_in) throw new Error("Nobody of this ticket is inside.");
    await q.query(list ? "UPDATE organiser_guests SET checked_in = 0 WHERE id = $1" : "UPDATE market_orders SET checked_in = 0 WHERE code = $1", [ref]);
    await q.query("INSERT INTO market_checkins (id, organization_id, event_id, ref, guest, people, by_user, by_name) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)", [`in_${crypto.randomUUID()}`, orgId, eventId, ref, r.name, -r.checked_in, actor.id, actor.name]);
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
