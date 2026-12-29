import { z } from "zod";
import type { AuthSessionView } from "@nightlifez/shared";
import { EVENT_CITY_NAMES } from "../cityNames.ts";
import { accessOf } from "../admin/people.ts";
import { getShopBridge } from "./bridge.ts";
import { HOUSE_ORG_ID } from "./config.ts";
import { readExtras } from "./events.ts";
import { unreadCount } from "./reports.ts";
import { syncSoon } from "./orders.ts";
import { db } from "./organisers.ts";
import { seatsOf } from "./team.ts";

/** The buyer's own page. Everything hangs on the WhatsApp number that WhatsApp has proven, never on a number somebody typed. */
export type Slot = "today" | "coming" | "past" | "off";
export interface MyTicket { /** paid by a companion: his first name */ gift: string; /** first names of companions who come with this ticket */ given: string; code: string; slot: Slot; event: string; when: string; /** Indian time, for the calendar */ starts: string; ends: string; place: string; address: string; photo: string; slug: string; kind: string; type: string; qty: number; people: number; total: number; due: number; name: string; paidAt: string; inside: number; until: string; pickup: string; message: string; refund: "" | "DUE" | "DONE"; by: string; bySlug: string; phone: string; map: string; photos: string; house: boolean }
export interface MyProfile { name: string; gender: "" | "Man" | "Woman" | "Other"; age: number | null; city: string; phone: string; since: string }
export interface Me { profile: MyProfile; tickets: MyTicket[]; /** started but not paid */ open: { code: string; event: string; total: number; at: string }[]; asks: { event: string; slug: string; when: string; status: "WAITING" | "YES" | "NO"; code: string }[]; reservations: { event: string; slug: string; when: string; status: string; people: number; code: string; reason: string }[]; /** reports of this person with a new answer */ answers: number; seats: { orgId: string; name: string; role: string }[]; admin: boolean }

const IST = 330 * 6e4, dayOf = (t: number) => new Date(t + IST).toISOString().slice(0, 10), at = (c: string) => `to_char(${c} AT TIME ZONE 'Asia/Kolkata','YYYY-MM-DD"T"HH24:MI')`;
export const digitsOf = (phone: string | null | undefined) => String(phone ?? "").replace(/\D/g, "");
/** A night that ends at 4 in the morning still belongs to the evening before. */
export function slotOf(t: { starts: string; ends: string; until: string; kind: string; off: boolean }, now = Date.now()): Slot {
  if (t.off) return "off"; const clock = new Date(now + IST).toISOString().slice(0, 16), today = dayOf(now - 6 * 36e5) < dayOf(now) && Number(clock.slice(11, 13)) < 6 ? dayOf(now - 864e5) : clock.slice(0, 10);
  if (t.until) return t.until >= clock.slice(0, 10) ? "coming" : "past";
  if (t.kind === "guide") return "coming";
  if (t.ends) { if (t.ends < clock) return "past"; return t.starts.slice(0, 10) <= clock.slice(0, 10) ? "today" : "coming"; }
  if (!t.starts) return "past"; const d = t.starts.slice(0, 10); return d === today || d === clock.slice(0, 10) ? "today" : d > today ? "coming" : "past";
}
const verified = (s: AuthSessionView) => { if (!s.user?.phone || !s.user.phoneVerifiedAt) throw new Error("Please log in with your WhatsApp number."); return digitsOf(s.user.phone); };

export async function getMe(s: AuthSessionView): Promise<Me> {
  const wa = verified(s), pool = await db(), shop = getShopBridge();
  await syncSoon().catch((e) => console.error("[me] sync", e instanceof Error ? e.message : e));
  const [rows, prof, asks, seats, live, held] = await Promise.all([
    pool.query(`SELECT o.code, o.event_name, o.event_when, to_char(o.event_date,'YYYY-MM-DD') AS d, o.place, o.qty, o.total_inr, o.buyer, o.age, o.gender, o.type_name, o.admits, o.paid_at, o.refund_state, o.checked_in, o.answers_json, o.organization_id, (o.phone <> ALL($1::text[]) OR o.phone IS NULL) AS gift, (SELECT p.name FROM mate_people p JOIN mate_gifts x ON x.from_id = p.user_id WHERE x.code = o.code AND x.to_id = $2) AS giver, (SELECT string_agg(COALESCE(p.name,'your companion'), ', ') FROM mate_gifts x LEFT JOIN mate_people p ON p.user_id = x.to_id WHERE x.code = o.code) AS given,
        e.slug, e.title, e.lifecycle_status, e.artwork_url, e.venue_name, e.extra_json, ${at("e.starts_at")} AS s, ${at("e.ends_at")} AS x, v.address, g.name AS org, g.slug AS org_slug, k.rest_inr, k.valid_days
      FROM market_orders o LEFT JOIN events e ON e.id = o.event_id LEFT JOIN venues v ON v.slug = e.venue_slug LEFT JOIN organizations g ON g.id = o.organization_id LEFT JOIN ticket_tiers k ON k.id = 'tier_' || o.event_id || '_' || o.type_id
      WHERE (o.phone = ANY($1::text[]) OR o.code IN (SELECT code FROM mate_gifts WHERE to_id = $2)) AND o.kind = 'TICKET' AND NOT o.is_test AND o.refund_state <> 'VOID' ORDER BY o.paid_at DESC LIMIT 300`, [[wa, `+${wa}`], s.user!.id]),
    pool.query("SELECT u.full_name, u.created_at, u.preferred_city_slug, p.name, p.gender, p.born_year, p.city FROM users u LEFT JOIN guest_profiles p ON p.user_id = u.id WHERE u.id = $1", [s.user!.id]),
    pool.query("SELECT j.status, j.code, e.title, e.slug, e.date_label, EXISTS (SELECT 1 FROM market_orders o WHERE o.event_id = j.event_id AND o.promo = j.code) AS used FROM join_requests j JOIN events e ON e.id = j.event_id WHERE j.phone = $1 AND e.ends_at > NOW() AND e.lifecycle_status = 'PUBLISHED' ORDER BY j.created_at DESC LIMIT 20", [wa.slice(-10)]),
    seatsOf(s), shop?.orders().catch(() => []) ?? [],
    pool.query("SELECT r.status, r.people, r.code, r.reason, e.title, e.slug, e.date_label, e.lifecycle_status AS st FROM market_reservations r JOIN events e ON e.id = r.event_id WHERE r.phone = $1 AND r.status <> 'OFF' AND e.ends_at > NOW() ORDER BY r.created_at DESC LIMIT 20", [wa.slice(-10)])
  ]);
  // our own nights have no event of their own in the accounts: the picture comes from the page with the same name
  const names = [...new Set(rows.rows.filter((r) => !r.slug).map((r) => String(r.event_name)))], own = names.length ? new Map((await pool.query("SELECT DISTINCT ON (title) title, slug, artwork_url FROM events WHERE organization_id = $1 AND title = ANY($2::text[]) AND lifecycle_status = 'PUBLISHED' ORDER BY title, starts_at DESC", [HOUSE_ORG_ID, names])).rows.map((r) => [String(r.title), r])) : new Map();
  const tickets = rows.rows.map((r): MyTicket => {
    const x = readExtras(r.extra_json), house = r.organization_id === HOUSE_ORG_ID, page = r.slug ? r : own.get(String(r.event_name)), until = r.valid_days ? dayOf(new Date(r.paid_at).getTime() + r.valid_days * 864e5) : "", off = r.refund_state !== "NONE" || r.lifecycle_status === "CANCELLED", base = { starts: String(r.s ?? r.d ?? ""), ends: String(r.x ?? ""), until, kind: r.slug ? x.kind : "event", off };
    const slot = slotOf(base), open = slot === "today" || slot === "coming";
    return { ...base, code: String(r.code), slot, event: String(r.title ?? r.event_name), when: String(r.event_when), place: String(r.venue_name ?? r.place), address: !r.slug ? String(r.place) : x.online ? "" : x.hideAddress && x.secretAddress ? x.secretAddress : String(r.address ?? ""), photo: String(page?.artwork_url ?? ""), slug: String(page?.slug ?? ""), type: String(r.type_name ?? ""), qty: r.gift ? 1 : r.qty, people: r.gift ? 1 : r.qty * r.admits, total: r.gift ? 0 : r.total_inr, gift: r.gift ? String(r.giver ?? "Your companion") : "", given: r.gift ? "" : String(r.given ?? ""), due: open ? (r.rest_inr ?? 0) * (r.gift ? 1 : r.qty) : 0, name: r.gift ? "" : String(r.buyer), paidAt: new Date(r.paid_at).toISOString(), inside: r.checked_in ?? 0,
      pickup: ((r.answers_json ?? []) as { q: string; a: string }[]).find((a) => a.q === "Where do you get in?")?.a ?? "", message: open ? x.message : "", refund: r.refund_state === "NONE" ? "" : ["REFUNDED", "DONE", "PAID"].includes(r.refund_state) ? "DONE" : "DUE", by: house ? "NIGHTLIFEZ" : String(r.org ?? ""), bySlug: house ? "" : String(r.org_slug ?? ""), phone: open ? x.phone : "", map: x.map, photos: slot === "past" ? x.photosLink : "", house };
  });
  const p = prof.rows[0] ?? {}, last = rows.rows.find((x) => !x.gift), born = p.born_year as number | null, full = String(p.full_name ?? "");
  return {
    profile: { name: String(p.name || last?.buyer || (full === "NIGHTLIFEZ Member" ? "" : full)), gender: (p.gender || last?.gender || "") as MyProfile["gender"], age: born ? new Date().getFullYear() - born : last?.age ?? null, city: String(p.city || p.preferred_city_slug || "bengaluru"), phone: s.user!.phone!, since: new Date(p.created_at ?? Date.now()).toISOString() },
    tickets, open: live.filter((o) => o.wa === wa && o.status !== "paid" && !o.test && !o.kind && Date.now() - o.at < 2 * 864e5).slice(0, 5).map((o) => ({ code: o.code, event: o.name, total: o.total, at: new Date(o.at).toISOString() })),
    asks: asks.rows.filter((r) => !r.used).map((r) => ({ event: String(r.title), slug: String(r.slug), when: String(r.date_label), status: r.status, code: r.status === "YES" ? String(r.code ?? "") : "" })),
    reservations: held.rows.map((r) => ({ event: String(r.title), slug: String(r.slug), when: String(r.date_label), status: r.st === "CANCELLED" ? "NO" : String(r.status), people: r.people, code: r.status === "YES" ? String(r.code) : "", reason: String(r.reason) })),
    seats: seats.map(({ orgId, name, role }) => ({ orgId, name, role })), admin: Boolean(await accessOf(s)), answers: await unreadCount(s.user!.id)
  };
}
const schema = z.object({
  name: z.string().trim().max(40).refine((n) => n.replace(/[^\p{L}]/gu, "").length >= 2, "Please type your name."), gender: z.enum(["Man", "Woman", "Other"], { message: "Please choose Man, Woman or Other." }),
  age: z.number({ message: "Please type your age." }).int().min(21, "NIGHTLIFEZ is for people from 21 up.").max(99, "Please check your age."), city: z.string().refine((c) => c in EVENT_CITY_NAMES, "Please choose your city.")
});
export async function saveMe(s: AuthSessionView, raw: unknown): Promise<void> {
  verified(s); const p = schema.safeParse(raw); if (!p.success) throw new Error(p.error.issues[0]!.message);
  const v = p.data, pool = await db();
  await pool.query("INSERT INTO guest_profiles (user_id, name, gender, born_year, city) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (user_id) DO UPDATE SET name = $2, gender = $3, born_year = $4, city = $5, updated_at = NOW()", [s.user!.id, v.name, v.gender, new Date().getFullYear() - v.age, v.city]);
  await pool.query("UPDATE users SET full_name = $2, preferred_city_slug = $3 WHERE id = $1", [s.user!.id, v.name, v.city]);
}
