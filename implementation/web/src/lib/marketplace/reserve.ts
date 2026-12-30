import crypto from "node:crypto";
import { recordAuditLog } from "../authStore.ts";
import { ring, ringAgain } from "./bell.ts";
import { callBot } from "./bridge.ts";
import { readExtras } from "./events.ts";
import { db, tx, type Actor } from "./organisers.ts";

/**
 * A place without a payment: the guest asks, the organiser says yes or no, the guest pays at the venue.
 * Until there is a yes the guest is told not to go. A yes puts him on the door list, so the door knows him.
 */
export type RState = "WAITING" | "YES" | "NO" | "OFF";
export interface Reservation { id: string; eventId: string; event: string; when: string; name: string; phone: string; age: number; people: number; arrive: string; note: string; status: RState; reason: string; code: string; at: string; came: number }
const PHONE = (raw: string) => raw.replace(/\D/g, "").replace(/^(0091|91|0)(?=\d{10}$)/, ""), ABC = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789", newCode = () => "R" + [...crypto.randomBytes(5)].map((b) => ABC[b % 32]).join("");
const bad = (error: string) => ({ error });
export async function askReserve(slug: string, raw: Record<string, unknown>): Promise<{ token: string } | { error: string }> {
  const name = String(raw.name ?? "").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 40), phone = PHONE(String(raw.phone ?? "")), age = Number(raw.age), people = Number(raw.people), arrive = String(raw.arrive ?? ""), note = String(raw.note ?? "").replace(/[\u0000-\u001f<>]/g, " ").trim().slice(0, 160);
  if (name.replace(/[^\p{L}]/gu, "").length < 2) return bad("Please type your name."); if (!/^[6-9]\d{9}$/.test(phone)) return bad("Please type your 10-digit WhatsApp number."); if (!Number.isInteger(age) || age < 21 || age > 99) return bad("You must be 21 or above."); if (arrive && !/^([01]\d|2[0-3]):[0-5]\d$/.test(arrive)) return bad("Please choose the time again.");
  const out = await tx(async (c): Promise<{ id: string; secret: string; org: string; title: string; when: string } | { error: string }> => {
    const e = (await c.query("SELECT id, title, date_label, organization_id, extra_json FROM events WHERE slug = $1 AND lifecycle_status = 'PUBLISHED' AND starts_at > NOW() - INTERVAL '3 hours' AND ends_at > NOW() FOR UPDATE", [slug])).rows[0], x = readExtras(e?.extra_json);
    if (!e || !x.reserve.on || x.approve || x.online) return bad("This event does not take reservations now.");
    if (!Number.isInteger(people) || people < 1 || people > x.reserve.max) return bad(`One reservation is for 1 to ${x.reserve.max} people.`);
    if ((await c.query("SELECT 1 FROM market_reservations WHERE event_id = $1 AND phone = $2 AND status IN ('WAITING','YES')", [e.id, phone])).rowCount) return bad("This number has a reservation already. Open this page on the same phone to see it.");
    const n = (await c.query("SELECT COALESCE(SUM(people),0)::int AS p, COUNT(*) FILTER (WHERE status = 'WAITING')::int AS w FROM market_reservations WHERE event_id = $1 AND status IN ('WAITING','YES')", [e.id])).rows[0];
    if (x.reserve.seats && n.p + people > x.reserve.seats) return bad(x.reserve.seats > n.p ? `Only ${x.reserve.seats - n.p} places are left to reserve. You can still book a ticket here.` : "All reservations are taken. You can still book a ticket here."); if (n.w >= 300) return bad("Too many people ask right now. Please try again later.");
    const id = `rv_${crypto.randomBytes(6).toString("hex")}`, secret = crypto.randomBytes(12).toString("hex");
    await c.query("INSERT INTO market_reservations (id, organization_id, event_id, secret, code, name, phone, age, people, arrive, note) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)", [id, e.organization_id, e.id, secret, newCode(), name, phone, age, people, arrive, note]);
    return { id, secret, org: String(e.organization_id), title: String(e.title), when: String(e.date_label) };
  });
  if ("error" in out) return out;
  await ring(out.org, "reserve", `🔔 ${name} wants to reserve for ${people}`, `${out.title}, ${out.when}. Tap to say yes or no.`, "/organiser/sell#events", `rv:${out.id}`);
  return { token: `${out.id}.${out.secret}` };
}
async function byToken(token: string) { const [id = "", secret = ""] = token.split("."); if (!/^rv_[0-9a-f]{12}$/.test(id) || !/^[0-9a-f]{24}$/.test(secret)) return null; const r = (await (await db()).query("SELECT r.*, e.title, e.date_label, e.starts_at, e.lifecycle_status FROM market_reservations r JOIN events e ON e.id = r.event_id WHERE r.id = $1", [id])).rows[0]; return r && crypto.timingSafeEqual(Buffer.from(String(r.secret)), Buffer.from(secret)) ? r : null; }
export interface RView { status: RState; people: number; arrive: string; name: string; code: string; reason: string; /** the event started and nobody answered */ late: boolean }
/** What the guest sees. While he looks and waits, the organiser's phone rings again. */
export async function reserveState(token: string): Promise<RView | null> {
  const r = await byToken(token); if (!r) return null; const off = r.lifecycle_status === "CANCELLED", late = r.status === "WAITING" && new Date(r.starts_at).getTime() < Date.now(); if (r.status === "WAITING" && !off) await ringAgain(String(r.id));
  return { status: off ? "NO" : r.status, people: r.people, arrive: String(r.arrive), name: String(r.name), code: r.status === "YES" && !off ? String(r.code) : "", reason: off ? "The event is cancelled." : String(r.reason), late };
}
export async function cancelReserve(token: string): Promise<boolean> {
  const r = await byToken(token); if (!r) return false;
  const was = await tx(async (c) => { const x = (await c.query("UPDATE market_reservations SET status = 'OFF', decided_at = NOW(), decided_by = 'guest' FROM (SELECT id AS i, status AS s FROM market_reservations WHERE id = $1 FOR UPDATE) o WHERE id = o.i AND o.s IN ('WAITING','YES') RETURNING o.s, guest_id", [r.id])).rows[0]; if (x?.guest_id) await c.query("DELETE FROM organiser_guests WHERE id = $1 AND checked_in = 0", [x.guest_id]); return x?.s as string | undefined; });
  if (was === "YES") await ring(String(r.organization_id), "reserve", `${r.name} cancelled the reservation for ${r.people}`, `${r.title}, ${r.date_label}. The place is free again.`, "/organiser/sell#events", `rvoff:${r.id}`); return Boolean(was);
}
export async function listReservations(orgId: string, eventId: string | null): Promise<Reservation[]> {
  return (await (await db()).query("SELECT r.*, e.title, e.date_label, COALESCE(g.checked_in,0) AS came FROM market_reservations r JOIN events e ON e.id = r.event_id LEFT JOIN organiser_guests g ON g.id = r.guest_id WHERE r.organization_id = $1 AND ($2::text IS NULL OR r.event_id = $2) ORDER BY (r.status = 'WAITING') DESC, r.created_at DESC LIMIT 500", [orgId, eventId])).rows.map((r) => ({ id: String(r.id), eventId: String(r.event_id), event: String(r.title), when: String(r.date_label), name: String(r.name), phone: String(r.phone), age: r.age, people: r.people, arrive: String(r.arrive), note: String(r.note), status: r.status, reason: String(r.reason), code: String(r.code), at: new Date(r.created_at).toISOString(), came: r.came }));
}
/** Yes or no. Two phones can tap at the same moment: only the first one counts. */
export async function decideReserve(orgId: string, id: string, yes: boolean, reason: string, actor: Actor): Promise<{ told: boolean }> {
  const why = reason.replace(/[\u0000-\u001f<>]/g, " ").trim().slice(0, 120);
  const r = await tx(async (c) => {
    const x = (await c.query("SELECT r.*, e.title, e.date_label, e.lifecycle_status FROM market_reservations r JOIN events e ON e.id = r.event_id WHERE r.id = $1 AND r.organization_id = $2 FOR UPDATE OF r", [id, orgId])).rows[0]; if (!x) throw new Error("This reservation is gone.");
    if (x.status === "OFF") throw new Error("The guest cancelled this reservation."); if (x.status !== "WAITING" && !(x.status === "YES" && !yes)) throw new Error("This reservation is answered already."); if (yes && x.lifecycle_status === "CANCELLED") throw new Error("This event is cancelled.");
    let guest = x.guest_id as string | null;
    if (yes) { guest = `gl_${crypto.randomBytes(6).toString("hex")}`; await c.query("INSERT INTO organiser_guests (id, organization_id, event_id, name, people, note, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7)", [guest, orgId, x.event_id, x.name, x.people, `Reservation ${x.code}, pays at the venue${x.arrive ? `, comes at ${x.arrive}` : ""}`, actor.id]); }
    else if (guest) { if ((await c.query("DELETE FROM organiser_guests WHERE id = $1 AND checked_in = 0", [guest])).rowCount === 0) throw new Error("These guests are inside already."); guest = null; }
    await c.query("UPDATE market_reservations SET status = $2, reason = $3, guest_id = $4, decided_at = NOW(), decided_by = $5 WHERE id = $1", [id, yes ? "YES" : "NO", yes ? "" : why, guest, actor.id]); return x;
  });
  await recordAuditLog({ actorUserId: actor.id, actorEmail: actor.email, actorRole: actor.role, action: yes ? "RESERVATION_CONFIRMED" : "RESERVATION_REFUSED", targetType: "reservation", targetId: id });
  // free on WhatsApp only if this number wrote to us in the last 24 hours; the page always shows the answer
  const told = await callBot<boolean>(`91${r.phone}`, "notice", yes ? `✅ Your reservation is confirmed\n\n${r.title}\n${r.date_label}\n${r.people} ${r.people === 1 ? "person" : "people"}${r.arrive ? `, ${r.arrive}` : ""}\nCode: ${r.code}\n\nShow this code at the door. You pay at the venue.` : `${r.title}: the organiser could not confirm your reservation.${why ? `\n“${why}”` : ""}\n\nThere are more events for you.`, { label: "See events", url: "https://nightlifez.com/events" }).catch(() => false);
  return { told: Boolean(told) };
}
