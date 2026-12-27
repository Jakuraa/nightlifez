import crypto from "node:crypto";
import { z } from "zod";
import { recordAuditLog } from "../authStore.ts";
import { getShopBridge, type ShopEvent } from "./bridge.ts";
import { HOUSE_ORG_ID } from "./config.ts";
import { buyerPrice } from "./fee.ts";
import { markRefundDue } from "./orders.ts";
import { assertOrganiserApproved, db, tx, type Actor } from "./organisers.ts";

const CATS = { club: "nightlife", party: "parties", meet: "meetups", trips: "experiences", games: "meetups", music: "concerts", comedy: "comedy", fun: "workshops" } as const;
type Cat = keyof typeof CATS;
export const EVENT_CATEGORIES: { id: Cat; label: string }[] = [
  { id: "club", label: "Club night" }, { id: "party", label: "Party" }, { id: "meet", label: "Meetup" }, { id: "music", label: "Live music" },
  { id: "comedy", label: "Comedy" }, { id: "games", label: "Games" }, { id: "trips", label: "Trip" }, { id: "fun", label: "Workshop" }
];
export const EVENT_CITIES = [["bengaluru", "Bengaluru"], ["chennai", "Chennai"], ["hyderabad", "Hyderabad"], ["coimbatore", "Coimbatore"], ["mumbai", "Mumbai"], ["goa", "Goa"], ["pune", "Pune"], ["new-delhi", "Delhi NCR"], ["kochi", "Kochi"], ["kolkata", "Kolkata"], ["ahmedabad", "Ahmedabad"], ["jaipur", "Jaipur"], ["chandigarh", "Chandigarh"], ["gurugram", "Gurugram"]].map(([id, label]) => ({ id: id!, label: label! }));
const at = z.string().regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d$/, "Please choose the date and time.");
const ticketType = z.object({
  id: z.string().regex(/^[a-z0-9]{0,8}$/).default(""),
  name: z.string().trim().min(2, "Please name each ticket, for example Early bird.").max(40, "A ticket name can have 40 letters."),
  price: z.number({ message: "Please type the ticket price." }).int("Please use whole rupees.").min(50, "The lowest ticket price is ₹50.").max(50_000, "The highest ticket price is ₹50,000."),
  tickets: z.number({ message: "Please type how many tickets you give us." }).int("Please type a whole number of tickets.").min(1, "Please type how many tickets you give us.").max(5_000, "5,000 tickets are the most for one type."),
  admits: z.number().int().min(1).max(10).default(1)
});
export const organiserEventSchema = z.object({
  id: z.string().trim().optional(),
  title: z.string().trim().min(4, "Please type the event name.").max(90),
  category: z.enum(Object.keys(CATS) as [Cat, ...Cat[]]),
  starts: at, ends: at,
  city: z.string().refine((c) => EVENT_CITIES.some((x) => x.id === c), "Please choose the city.").default("bengaluru"),
  venueName: z.string().trim().min(3, "Please type the place name.").max(80),
  venueAddress: z.string().trim().min(10, "Please type the full address of the place.").max(200),
  about: z.string().trim().min(20, "Please write one or two lines about the event.").max(600),
  types: z.array(ticketType).min(1, "Please add a ticket.").max(8, "8 ticket types are the most."),
  photoId: z.string().trim().regex(/^ev_[0-9a-f]{32}$/, "Please add an event photo."),
  publish: z.boolean()
}).refine((v) => v.ends > v.starts, { message: "The end time must be after the start time.", path: ["ends"] })
  .refine((v) => new Set(v.types.map((t) => t.name.toLowerCase())).size === v.types.length, { message: "Two tickets have the same name.", path: ["types"] });

const tierId = (event: string, key: string) => `tier_${event}_${key}`, tierKey = (id: string, event: string) => id.slice(`tier_${event}_`.length);
interface TierRow { id: string; name: string; price_inr: number; total_quota: number; admits: number }
const TIERS = "(SELECT jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'price_inr', t.price_inr, 'total_quota', t.total_quota, 'admits', t.admits) ORDER BY t.section_id) FROM ticket_tiers t WHERE t.event_id = e.id) AS tiers";
const toUtc = (s: string) => new Date(`${s}:00+05:30`);
const slugOf = (s: string) => s.toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "event";
function dateLabel(s: string): string {
  return new Intl.DateTimeFormat("en-IN", { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" }).format(toUtc(s));
}

/** Creates or changes an organiser's event, with its place, ticket and photo, in one step. */
export async function saveOrganiserEvent(orgId: string, raw: unknown, actor: Actor): Promise<{ id: string; slug: string; published: boolean }> {
  const parsed = organiserEventSchema.safeParse(raw);
  if (!parsed.success) throw new Error(parsed.error.issues[0]!.message);
  const v = parsed.data;
  if (toUtc(v.starts).getTime() < Date.now()) throw new Error("The start time is already over.");
  if (v.publish) await assertOrganiserApproved(orgId);
  const out = await tx(async (c) => {
    const org = (await c.query("SELECT name, rating, tenure_label, approval_status FROM organizations WHERE id = $1 FOR UPDATE", [orgId])).rows[0];
    if (!org) throw new Error("Organiser not found.");
    if (v.publish && org.approval_status !== "APPROVED") throw new Error("Your organiser account is waiting for approval. You can save drafts, but not publish yet.");
    if (!(await c.query("SELECT 1 FROM media_files WHERE id = $1 AND organization_id = $2 AND kind = 'EVENT'", [v.photoId, orgId])).rowCount) throw new Error("Please add an event photo.");
    const old = v.id ? (await c.query("SELECT * FROM events WHERE id = $1 FOR UPDATE", [v.id])).rows[0] : null;
    if (v.id && (!old || old.organization_id !== orgId)) throw new Error("Event not found.");
    if (old?.lifecycle_status === "CANCELLED") throw new Error("A cancelled event cannot be changed. Please make a new one.");
    const id = old ? String(old.id) : `evt_${crypto.randomUUID().slice(0, 12)}`, slug = old ? String(old.slug) : `${slugOf(v.title)}-${crypto.randomBytes(3).toString("hex")}`;
    if (old) { // people who already paid must get what they bought
      const sold = (await c.query("SELECT COALESCE(SUM(qty),0)::int AS n FROM market_orders WHERE event_id = $1 AND refund_state = 'NONE' AND NOT is_test", [id])).rows[0].n as number;
      if (sold > 0 && (new Date(old.starts_at).getTime() !== toUtc(v.starts).getTime() || old.venue_name !== v.venueName || old.city_slug !== v.city)) throw new Error(`${sold} tickets are already sold. The date and the place cannot be changed now. Please cancel the event if it moves.`);
      const by = (await c.query("SELECT COALESCE(type_id,'') AS t, MAX(type_name) AS n, SUM(qty)::int AS n2, MAX(admits)::int AS ad FROM market_orders WHERE event_id = $1 AND refund_state = 'NONE' AND NOT is_test GROUP BY 1", [id])).rows as { t: string; n: string | null; n2: number; ad: number }[];
      for (const b of by) {
        const t = v.types.find((x) => x.id === b.t); if (!t) throw new Error(`${b.n2} “${b.n ?? "Entry pass"}” tickets are already sold, so this ticket type must stay.`);
        if (b.n2 > t.tickets) throw new Error(`${b.n2} “${t.name}” tickets are already sold, so the number cannot be lower.`);
        if (b.ad !== t.admits) throw new Error(`“${t.name}” is already sold. How many people it lets in cannot change now.`);
      }
    }
    // every ticket type gets its own short id, which never changes: orders and stock point to it
    const known = new Set<string>(old ? (await c.query("SELECT id FROM ticket_tiers WHERE event_id = $1", [id])).rows.map((r) => tierKey(String(r.id), id)) : []), seen = new Set<string>();
    const types = v.types.map((t) => { if (t.id && known.has(t.id) && !seen.has(t.id)) { seen.add(t.id); return t; } let k; do k = crypto.randomBytes(3).toString("hex"); while (known.has(k) || seen.has(k)); seen.add(k); return { ...t, id: k }; });
    const total = types.reduce((a, t) => a + t.tickets, 0);
    const venueSlug = `o-${id}`; // one place per event: an organiser can never change another organiser's place
    await c.query(
      `INSERT INTO venues (slug, name, city_slug, address, headline, summary, open_status_label, timings_json, facilities_json, sections_json, organization_id, approval_status, capacity_total)
       VALUES ($1,$2,$6,$3,$2,$3,'','[]','[]','[]',$4,'APPROVED',$5)
       ON CONFLICT (slug) DO UPDATE SET name=$2, city_slug=$6, address=$3, headline=$2, summary=$3, capacity_total=$5`, [venueSlug, v.venueName, v.venueAddress, orgId, total, v.city]);
    const status = v.publish ? "PUBLISHED" : "DRAFT", art = `/api/media/${v.photoId}`;
    await c.query(
      `INSERT INTO events (id, slug, title, category, city_slug, venue_slug, venue_name, starts_at, ends_at, date_label, artwork_url, age_limit, organizer_name, organizer_rating, organizer_tenure, summary,
         highlights_json, facilities_json, policies_json, lineup_json, sales_timeline_json, active_phase, accent_color, organization_id, lifecycle_status, visibility, created_by, shop_category, updated_at)
       VALUES ($1,$2,$3,$4,$20,$5,$6,$7,$8,$9,$10,'21+',$11,$12,$13,$14,'[]','[]',$16,'[]','[]','GENERAL_SALE','#5B3DF5',$17,$18,'PUBLIC',$19,$15,NOW())
       ON CONFLICT (id) DO UPDATE SET title=$3, category=$4, city_slug=$20, venue_name=$6, starts_at=$7, ends_at=$8, date_label=$9, artwork_url=$10, summary=$14, shop_category=$15, lifecycle_status=$18, updated_at=NOW()`,
      [id, slug, v.title, CATS[v.category], venueSlug, v.venueName, toUtc(v.starts), toUtc(v.ends), dateLabel(v.starts), art, org.name, org.rating, org.tenure_label, v.about,
        v.category, JSON.stringify(["21+ only. Please carry a valid ID.", "Full refund if the event is cancelled."]), orgId, status, actor.id, v.city]);
    await c.query("DELETE FROM ticket_tiers WHERE event_id = $1 AND NOT (id = ANY($2::text[]))", [id, types.map((t) => tierId(id, t.id))]);
    for (const [i, t] of types.entries()) await c.query(
      `INSERT INTO ticket_tiers (id, event_id, section_id, name, description, price_inr, total_quota, remaining_quota, max_per_order, sales_phase, admits)
       VALUES ($1,$2,$7,$3,$4,$5,$6,$6,4,'GENERAL_SALE',$8) ON CONFLICT (id) DO UPDATE SET section_id=$7, name=$3, description=$4, price_inr=$5, total_quota=$6, remaining_quota=$6, admits=$8`,
      [tierId(id, t.id), id, t.name, t.admits > 1 ? `Entry for ${t.admits} people` : "Entry for one person", t.price, t.tickets, `ga${i}`, t.admits]);
    await recordAuditLog({ actorUserId: actor.id, actorEmail: actor.email, actorRole: actor.role, action: old ? "EVENT_UPDATED" : "EVENT_CREATED", targetType: "event", targetId: id, afterJson: { title: v.title, types: types.map((t) => [t.name, t.price, t.tickets]), status } }, c);
    return { id, slug, published: v.publish };
  });
  await publishOrganiserEvents();
  return out;
}

/** Stops sales at once. Everyone who paid is put on the refund list, and unpaid settlements for them stop. */
export async function cancelOrganiserEvent(orgId: string, eventId: string, reason: string, actor: Actor) {
  if (reason.trim().length < 5) throw new Error("Please write why the event is cancelled.");
  const pool = await db();
  const r = await pool.query("UPDATE events SET lifecycle_status = 'CANCELLED', moderation_notes = $3, updated_at = NOW() WHERE id = $1 AND organization_id = $2 AND lifecycle_status <> 'CANCELLED'", [eventId, orgId, reason.trim()]);
  if (!r.rowCount) throw new Error("Event not found.");
  await publishOrganiserEvents();
  const codes = (await pool.query("SELECT code FROM market_orders WHERE event_id = $1 AND refund_state = 'NONE'", [eventId])).rows.map((x) => String(x.code));
  await recordAuditLog({ actorUserId: actor.id, actorEmail: actor.email, actorRole: actor.role, action: "EVENT_CANCELLED", targetType: "event", targetId: eventId, afterJson: { reason, orders: codes.length } });
  return codes.length ? markRefundDue(codes, `Event cancelled: ${reason.trim()}`, actor) : { marked: 0, undone: 0 };
}

const PUBLIC_ORIGIN = () => process.env.NIGHTLIFEZ_PUBLIC_MEDIA_ORIGIN?.trim() || "https://partner.nightlifez.com";
/** Writes every published event of an approved organiser into the shared list (website + WhatsApp read the same one). */
export async function publishOrganiserEvents(): Promise<number> {
  const shop = getShopBridge();
  const rows = (await (await db()).query(
    `SELECT e.id, e.slug, e.title, e.summary, e.artwork_url, e.shop_category, e.city_slug, e.venue_name, v.address, ${TIERS}, g.id AS oid, g.name AS org,
       to_char(e.starts_at AT TIME ZONE 'Asia/Kolkata','YYYY-MM-DD"T"HH24:MI') AS s, to_char(e.ends_at AT TIME ZONE 'Asia/Kolkata','YYYY-MM-DD"T"HH24:MI') AS x
     FROM events e JOIN organizations g ON g.id = e.organization_id JOIN organiser_verifications q ON q.organization_id = g.id JOIN venues v ON v.slug = e.venue_slug
     WHERE e.lifecycle_status = 'PUBLISHED' AND e.visibility = 'PUBLIC' AND g.approval_status = 'APPROVED' AND q.status = 'APPROVED' AND g.id <> $1 AND e.starts_at > NOW() ORDER BY e.starts_at LIMIT 1000`, [HOUSE_ORG_ID])).rows;
  const items: ShopEvent[] = rows.filter((r) => r.tiers?.length).map((r) => { const tiers = r.tiers as TierRow[], low = Math.min(...tiers.map((t) => t.price_inr)); return {
    slug: String(r.slug), n: String(r.title), s: String(r.s).slice(0, 10), t: String(r.s).slice(11, 16), e: String(r.x), p: buyerPrice(low), tp: low, org: String(r.org), oid: String(r.oid), eid: String(r.id),
    cap: tiers.reduce((a, t) => a + t.total_quota, 0), types: tiers.map((t) => ({ id: tierKey(t.id, String(r.id)), n: t.name, p: buyerPrice(t.price_inr), tp: t.price_inr, cap: t.total_quota, ad: t.admits })), v: String(r.venue_name), a: String(r.address), c: String(r.shop_category ?? "party"), ci: EVENT_CITIES.find((x) => x.id === r.city_slug)?.label ?? "Bengaluru", img: r.artwork_url ? new URL(String(r.artwork_url), PUBLIC_ORIGIN()).href : null, x: String(r.summary)
  }; });
  if (shop) await shop.publish(items);
  return items.length;
}

export async function listOrganiserEvents(orgId: string) {
  const r = await (await db()).query(
    `SELECT e.id, e.slug, e.title, e.lifecycle_status, e.artwork_url, e.venue_name, e.city_slug, e.summary, e.shop_category, v.address, ${TIERS},
       to_char(e.starts_at AT TIME ZONE 'Asia/Kolkata','YYYY-MM-DD"T"HH24:MI') AS s, to_char(e.ends_at AT TIME ZONE 'Asia/Kolkata','YYYY-MM-DD"T"HH24:MI') AS x, e.date_label, e.ends_at < NOW() AS over,
       (SELECT jsonb_object_agg(k, n) FROM (SELECT COALESCE(o.type_id,'') AS k, SUM(o.qty)::int AS n FROM market_orders o WHERE o.event_id = e.id AND o.refund_state = 'NONE' AND NOT o.is_test GROUP BY 1) z) AS sold_by,
       (SELECT COALESCE(SUM(o.tickets_inr),0)::int FROM market_orders o WHERE o.event_id = e.id AND o.refund_state = 'NONE' AND NOT o.is_test) AS money
     FROM events e JOIN venues v ON v.slug = e.venue_slug WHERE e.organization_id = $1 ORDER BY e.starts_at DESC LIMIT 100`, [orgId]);
  return r.rows.map((e) => {
    const soldBy = (e.sold_by ?? {}) as Record<string, number>, types = ((e.tiers ?? []) as TierRow[]).map((t) => { const id = tierKey(t.id, String(e.id)); return { id, name: t.name, price: t.price_inr, buyerPays: buyerPrice(t.price_inr), tickets: t.total_quota, admits: t.admits, sold: soldBy[id] ?? 0 }; }), low = Math.min(...types.map((t) => t.price));
    return { id: String(e.id), slug: String(e.slug), title: String(e.title), status: String(e.lifecycle_status), photo: String(e.artwork_url ?? ""), photoId: String(e.artwork_url ?? "").split("/").pop() ?? "", venueName: String(e.venue_name), venueAddress: String(e.address), about: String(e.summary), category: String(e.shop_category ?? "party"), city: String(e.city_slug), types, price: low, buyerPays: buyerPrice(low), tickets: types.reduce((a, t) => a + t.tickets, 0), sold: Object.values(soldBy).reduce((a, n) => a + n, 0), money: e.money as number, over: Boolean(e.over), starts: String(e.s), ends: String(e.x), when: String(e.date_label) };
  });
}

/** Stops the sale for a while or starts it again. Tickets already sold stay valid. */
export async function pauseOrganiserEvent(orgId: string, eventId: string, on: boolean, actor: Actor): Promise<{ status: string }> {
  if (!on) await assertOrganiserApproved(orgId);
  const r = await (await db()).query("UPDATE events SET lifecycle_status = $3, updated_at = NOW() WHERE id = $1 AND organization_id = $2 AND lifecycle_status = $4 AND ($3 = 'PAUSED' OR starts_at > NOW())", [eventId, orgId, on ? "PAUSED" : "PUBLISHED", on ? "PUBLISHED" : "PAUSED"]);
  if (!r.rowCount) throw new Error(on ? "This event is not on sale." : "This event cannot go on sale any more.");
  await publishOrganiserEvents();
  await recordAuditLog({ actorUserId: actor.id, actorEmail: actor.email, actorRole: actor.role, action: on ? "EVENT_PAUSED" : "EVENT_RESUMED", targetType: "event", targetId: eventId });
  return { status: on ? "PAUSED" : "PUBLISHED" };
}
