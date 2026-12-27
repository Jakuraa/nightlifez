import crypto from "node:crypto";
import { z } from "zod";
import { recordAuditLog } from "../authStore.ts";
import { getShopBridge, type ShopCode, type ShopEvent } from "./bridge.ts";
import { HOUSE_ORG_ID } from "./config.ts";
import { buyerPrice } from "./fee.ts";
import { markRefundDue, syncPaidOrders } from "./orders.ts";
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
  price: z.number({ message: "Please type the ticket price." }).int("Please use whole rupees.").min(0).max(50_000, "The highest ticket price is ₹50,000.").refine((n) => n === 0 || n >= 50, "The lowest ticket price is ₹50. Choose Free for a free ticket."),
  tickets: z.number({ message: "Please type how many tickets you give us." }).int("Please type a whole number of tickets.").min(1, "Please type how many tickets you give us.").max(5_000, "5,000 tickets are the most for one type."),
  admits: z.number().int().min(1).max(10).default(1),
  /** selling time: from, until. Empty = from now until booking closes */
  from: z.union([at, z.literal("")]).default(""), until: z.union([at, z.literal("")]).default(""),
  min: z.number().int().min(1).max(10).default(1), max: z.number().int().min(1).max(10).default(4),
  hidden: z.boolean().default(false),
  /** opens when the ticket with this name is sold out */
  after: z.string().trim().max(40).default(""),
  perks: z.string().trim().max(200, "The ticket text can have 200 letters.").default("")
}).refine((t) => !t.from || !t.until || t.until > t.from, "A ticket must stop selling after it starts selling.").refine((t) => t.max >= t.min, "The most tickets in one booking must be at least the fewest.");
const line = (n: number) => z.string().trim().min(1).max(n);
const url = (rx: RegExp, msg: string) => z.string().trim().max(400).refine((u) => !u || rx.test(u), msg).default("");
export const extrasSchema = z.object({
  doors: z.union([z.string().regex(/^\d\d:\d\d$/), z.literal("")]).default(""),
  lineup: z.array(z.object({ name: line(60), role: z.string().trim().max(60).default("") })).max(12).default([]),
  includes: z.array(line(80)).max(10).default([]),
  rules: z.array(line(120)).max(10).default([]),
  faq: z.array(z.object({ q: line(120), a: line(400) })).max(8).default([]),
  dress: z.string().trim().max(80).default(""),
  refund: z.enum(["none", "24h", "48h", "7d"]).default("none"),
  map: url(/^https:\/\/(maps\.app\.goo\.gl|goo\.gl\/maps|(www\.)?google\.(com|co\.in)\/maps|maps\.google\.com)/, "Please paste a Google Maps link."),
  video: url(/^https:\/\/((www\.|m\.)?youtube\.com|youtu\.be|(www\.)?instagram\.com)\//, "The video link must be from YouTube or Instagram."),
  gallery: z.array(z.string().regex(/^ev_[0-9a-f]{32}$/)).max(5, "5 more photos are the most.").default([]),
  questions: z.array(z.object({ id: z.string().regex(/^[a-z0-9]{1,8}$/), q: line(100), must: z.boolean().default(false), options: z.array(line(40)).max(8).default([]) })).max(3, "3 questions are the most. More questions mean fewer bookings.").default([]),
  unlisted: z.boolean().default(false),
  closes: z.enum(["start", "1h", "3h", "end"]).default("start"),
  message: z.string().trim().max(300).default("")
});
export type Extras = z.infer<typeof extrasSchema>;
export const readExtras = (raw: unknown): Extras => { const r = extrasSchema.safeParse(raw ?? {}); return r.success ? r.data : extrasSchema.parse({}); };
export const organiserEventSchema = z.object({
  id: z.string().trim().optional(),
  title: z.string().trim().min(4, "Please type the event name.").max(90),
  category: z.enum(Object.keys(CATS) as [Cat, ...Cat[]]),
  starts: at, ends: at,
  city: z.string().refine((c) => EVENT_CITIES.some((x) => x.id === c), "Please choose the city.").default("bengaluru"),
  venueName: z.string().trim().min(3, "Please type the place name.").max(80),
  venueAddress: z.string().trim().min(10, "Please type the full address of the place.").max(200),
  about: z.string().trim().min(20, "Please write one or two lines about the event.").max(2000),
  extras: extrasSchema.default(() => extrasSchema.parse({})),
  /** the same event again every week: this many dates in all */
  weeks: z.number().int().min(1).max(12).default(1),
  types: z.array(ticketType).min(1, "Please add a ticket.").max(8, "8 ticket types are the most."),
  photoId: z.string().trim().regex(/^ev_[0-9a-f]{32}$/, "Please add an event photo."),
  publish: z.boolean()
}).refine((v) => v.ends > v.starts, { message: "The end time must be after the start time.", path: ["ends"] })
  .refine((v) => new Set(v.types.map((t) => t.name.toLowerCase())).size === v.types.length, { message: "Two tickets have the same name.", path: ["types"] })
  .refine((v) => v.types.some((t) => !t.hidden), { message: "At least one ticket must be open for everybody.", path: ["types"] })
  .refine((v) => v.types.every((t) => !t.after || (t.after.toLowerCase() !== t.name.toLowerCase() && v.types.some((x) => x.name.toLowerCase() === t.after.toLowerCase() && !x.after))), { message: "Please check which ticket opens after which.", path: ["types"] })
  .refine((v) => v.types.every((t) => (!t.until || t.until <= v.ends) && (!t.from || t.from < v.ends)), { message: "A ticket cannot sell after the event is over.", path: ["types"] });

const tierId = (event: string, key: string) => `tier_${event}_${key}`, tierKey = (id: string, event: string) => id.slice(`tier_${event}_`.length);
interface TierRow { id: string; name: string; price_inr: number; total_quota: number; admits: number; f: string | null; u: string | null; min: number; max: number; hidden: boolean; af: string | null; perks: string }
const IST = (c: string) => `to_char(${c} AT TIME ZONE 'Asia/Kolkata','YYYY-MM-DD"T"HH24:MI')`;
const TIERS = `(SELECT jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'price_inr', t.price_inr, 'total_quota', t.total_quota, 'admits', t.admits, 'f', ${IST("t.sale_starts")}, 'u', ${IST("t.sale_ends")}, 'min', t.min_per_order, 'max', t.max_per_order, 'hidden', t.hidden, 'af', t.after_key, 'perks', t.perks) ORDER BY t.section_id) FROM ticket_tiers t WHERE t.event_id = e.id) AS tiers`;
const toUtc = (s: string) => new Date(`${s}:00+05:30`);
/** When booking ends, from the organiser's choice. */
const closing = (v: { starts: string; ends: string; extras: Extras }) => (v.extras.closes === "end" ? toUtc(v.ends) : new Date(toUtc(v.starts).getTime() - ({ start: 0, "1h": 1, "3h": 3 } as const)[v.extras.closes] * 36e5));
export const REFUND_TEXT: Record<Extras["refund"], string> = { none: "No refund if your plan changes. Full refund if the event is cancelled.", "24h": "Refund of the ticket price until 24 hours before the start. Full refund if the event is cancelled.", "48h": "Refund of the ticket price until 48 hours before the start. Full refund if the event is cancelled.", "7d": "Refund of the ticket price until 7 days before the start. Full refund if the event is cancelled." };
const slugOf = (s: string) => s.toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "event";
function dateLabel(s: string): string {
  return new Intl.DateTimeFormat("en-IN", { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" }).format(toUtc(s));
}

const later = (s: string, weeks: number) => (s ? new Date(Date.parse(`${s}:00Z`) + weeks * 7 * 864e5).toISOString().slice(0, 16) : s);
/** Creates or changes an organiser's event, with its place, tickets and photos, in one step. A new event can repeat every week. */
export async function saveOrganiserEvent(orgId: string, raw: unknown, actor: Actor): Promise<{ id: string; slug: string; published: boolean; made: number }> {
  const parsed = organiserEventSchema.safeParse(raw);
  if (!parsed.success) throw new Error(parsed.error.issues[0]!.message);
  const v = parsed.data;
  const first = await saveOne(orgId, v, actor);
  // each date is an event of its own: own stock, own guest list, own numbers
  if (!v.id) for (let i = 1; i < v.weeks; i++) await saveOne(orgId, { ...v, starts: later(v.starts, i), ends: later(v.ends, i), types: v.types.map((t) => ({ ...t, id: "", from: later(t.from, i), until: later(t.until, i) })) }, actor);
  await publishOrganiserEvents();
  return { ...first, made: v.id ? 1 : v.weeks };
}
async function saveOne(orgId: string, v: z.infer<typeof organiserEventSchema>, actor: Actor): Promise<{ id: string; slug: string; published: boolean }> {
  if (toUtc(v.starts).getTime() < Date.now()) throw new Error("The start time is already over.");
  if (v.publish) await assertOrganiserApproved(orgId);
  const out = await tx(async (c) => {
    const org = (await c.query("SELECT name, rating, tenure_label, approval_status FROM organizations WHERE id = $1 FOR UPDATE", [orgId])).rows[0];
    if (!org) throw new Error("Organiser not found.");
    if (v.publish && org.approval_status !== "APPROVED") throw new Error("Your organiser account is waiting for approval. You can save drafts, but not publish yet.");
    const photos = [...new Set([v.photoId, ...v.extras.gallery])];
    if ((await c.query("SELECT 1 FROM media_files WHERE id = ANY($1::text[]) AND organization_id = $2 AND kind = 'EVENT'", [photos, orgId])).rowCount !== photos.length) throw new Error("Please add an event photo.");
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
        if (t.price === 0 && (await c.query("SELECT 1 FROM ticket_tiers WHERE id = $1 AND price_inr > 0", [tierId(id, t.id)])).rowCount) throw new Error(`“${t.name}” is already sold for money, so it cannot become free. Please add a new free ticket.`);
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
    const keyOf = (name: string) => types.find((t) => t.name.toLowerCase() === name.toLowerCase())?.id ?? null, refund = REFUND_TEXT[v.extras.refund];
    const status = v.publish ? "PUBLISHED" : "DRAFT", art = `/api/media/${v.photoId}`;
    await c.query(
      `INSERT INTO events (id, slug, title, category, city_slug, venue_slug, venue_name, starts_at, ends_at, date_label, artwork_url, extra_json, sales_end, visibility, age_limit, organizer_name, organizer_rating, organizer_tenure, summary,
         highlights_json, facilities_json, policies_json, lineup_json, sales_timeline_json, active_phase, accent_color, organization_id, lifecycle_status, created_by, shop_category, updated_at)
       VALUES ($1,$2,$3,$4,$20,$5,$6,$7,$8,$9,$10,$21,$22,$23,'21+',$11,$12,$13,$14,'[]','[]',$16,'[]','[]','GENERAL_SALE','#5B3DF5',$17,$18,$19,$15,NOW())
       ON CONFLICT (id) DO UPDATE SET title=$3, category=$4, city_slug=$20, venue_name=$6, starts_at=$7, ends_at=$8, date_label=$9, artwork_url=$10, extra_json=$21, sales_end=$22, visibility=$23, policies_json=$16, summary=$14, shop_category=$15, lifecycle_status=$18, updated_at=NOW()`,
      [id, slug, v.title, CATS[v.category], venueSlug, v.venueName, toUtc(v.starts), toUtc(v.ends), dateLabel(v.starts), art, org.name, org.rating, org.tenure_label, v.about,
        v.category, JSON.stringify(["21+ only. Please carry a valid ID.", refund, ...v.extras.rules]), orgId, status, actor.id, v.city, JSON.stringify(v.extras), closing(v), v.extras.unlisted ? "UNLISTED" : "PUBLIC"]);
    await c.query("DELETE FROM ticket_tiers WHERE event_id = $1 AND NOT (id = ANY($2::text[]))", [id, types.map((t) => tierId(id, t.id))]);
    for (const [i, t] of types.entries()) await c.query(
      `INSERT INTO ticket_tiers (id, event_id, section_id, name, description, price_inr, total_quota, remaining_quota, max_per_order, sales_phase, admits, sale_starts, sale_ends, min_per_order, hidden, after_key, perks)
       VALUES ($1,$2,$7,$3,$4,$5,$6,$6,$9,'GENERAL_SALE',$8,$10,$11,$12,$13,$14,$15) ON CONFLICT (id) DO UPDATE SET section_id=$7, name=$3, description=$4, price_inr=$5, total_quota=$6, remaining_quota=$6, admits=$8, max_per_order=$9, sale_starts=$10, sale_ends=$11, min_per_order=$12, hidden=$13, after_key=$14, perks=$15`,
      [tierId(id, t.id), id, t.name, t.admits > 1 ? `Entry for ${t.admits} people` : "Entry for one person", t.price, t.tickets, `ga${i}`, t.admits, t.max, t.from ? toUtc(t.from) : null, t.until ? toUtc(t.until) : null, t.min, t.hidden, t.after ? keyOf(t.after) : null, t.perks]);
    await recordAuditLog({ actorUserId: actor.id, actorEmail: actor.email, actorRole: actor.role, action: old ? "EVENT_UPDATED" : "EVENT_CREATED", targetType: "event", targetId: id, afterJson: { title: v.title, types: types.map((t) => [t.name, t.price, t.tickets]), status } }, c);
    return { id, slug, published: v.publish };
  });
  return out;
}

/** Stops sales at once. Everyone who paid is put on the refund list, and unpaid settlements for them stop. */
export async function cancelOrganiserEvent(orgId: string, eventId: string, reason: string, actor: Actor) {
  if (reason.trim().length < 5) throw new Error("Please write why the event is cancelled.");
  const pool = await db();
  const r = await pool.query("UPDATE events SET lifecycle_status = 'CANCELLED', moderation_notes = $3, updated_at = NOW() WHERE id = $1 AND organization_id = $2 AND lifecycle_status <> 'CANCELLED'", [eventId, orgId, reason.trim()]);
  if (!r.rowCount) throw new Error("Event not found.");
  await publishOrganiserEvents();
  await syncPaidOrders().catch((e) => console.error("[market] sync at cancel", e instanceof Error ? e.message : e)); // somebody may have paid a moment ago
  const codes = (await pool.query("SELECT code FROM market_orders WHERE event_id = $1 AND refund_state = 'NONE'", [eventId])).rows.map((x) => String(x.code));
  await recordAuditLog({ actorUserId: actor.id, actorEmail: actor.email, actorRole: actor.role, action: "EVENT_CANCELLED", targetType: "event", targetId: eventId, afterJson: { reason, orders: codes.length } });
  return codes.length ? markRefundDue(codes, `Event cancelled: ${reason.trim()}`, actor) : { marked: 0, undone: 0 };
}

const PUBLIC_ORIGIN = () => process.env.NIGHTLIFEZ_PUBLIC_MEDIA_ORIGIN?.trim() || "https://partner.nightlifez.com";
/** Writes every published event of an approved organiser into the shared list (website + WhatsApp read the same one). */
export async function publishOrganiserEvents(): Promise<number> {
  const shop = getShopBridge();
  const rows = (await (await db()).query(
    `SELECT e.id, e.slug, e.title, e.summary, e.artwork_url, e.shop_category, e.city_slug, e.venue_name, v.address, ${TIERS}, g.id AS oid, g.name AS org, e.extra_json, e.visibility, ${IST("e.sales_end")} AS cl, EXISTS (SELECT 1 FROM organiser_codes k WHERE k.event_id = e.id) AS cd,
       to_char(e.starts_at AT TIME ZONE 'Asia/Kolkata','YYYY-MM-DD"T"HH24:MI') AS s, to_char(e.ends_at AT TIME ZONE 'Asia/Kolkata','YYYY-MM-DD"T"HH24:MI') AS x
     FROM events e JOIN organizations g ON g.id = e.organization_id JOIN venues v ON v.slug = e.venue_slug
     WHERE e.lifecycle_status = 'PUBLISHED' AND e.visibility IN ('PUBLIC','UNLISTED') AND g.approval_status = 'APPROVED' AND g.id <> $1 AND COALESCE(e.sales_end, e.starts_at) > NOW() ORDER BY e.starts_at LIMIT 1000`, [HOUSE_ORG_ID])).rows;
  const items: ShopEvent[] = rows.filter((r) => r.tiers?.length).map((r) => { const tiers = r.tiers as TierRow[], low = Math.min(...tiers.filter((t) => !t.hidden).map((t) => t.price_inr)), x = readExtras(r.extra_json); return {
    slug: String(r.slug), n: String(r.title), s: String(r.s).slice(0, 10), t: String(r.s).slice(11, 16), e: String(r.x), p: buyerPrice(low), tp: low, org: String(r.org), oid: String(r.oid), eid: String(r.id),
    cap: tiers.reduce((a, t) => a + t.total_quota, 0), types: tiers.map((t) => ({ id: tierKey(t.id, String(r.id)), n: t.name, p: buyerPrice(t.price_inr), tp: t.price_inr, cap: t.total_quota, ad: t.admits, min: t.min, max: t.max, ...(t.f ? { f: t.f } : {}), ...(t.u ? { u: t.u } : {}), ...(t.af ? { af: t.af } : {}), ...(t.hidden ? { hid: true as const } : {}), ...(t.perks ? { x: t.perks } : {}) })),
    ...(r.cl ? { cl: String(r.cl) } : {}), ...(r.visibility === "UNLISTED" ? { un: true as const } : {}), ...(x.questions.length ? { qs: x.questions.map((q) => ({ id: q.id, q: q.q, ...(q.must ? { must: true } : {}), ...(q.options.length ? { o: q.options } : {}) })) } : {}), ...(r.cd ? { cd: true as const } : {}), ...(x.message ? { nt: x.message } : {}), v: String(r.venue_name), a: String(r.address), c: String(r.shop_category ?? "party"), ci: EVENT_CITIES.find((x) => x.id === r.city_slug)?.label ?? "Bengaluru", img: r.artwork_url ? new URL(String(r.artwork_url), PUBLIC_ORIGIN()).href : null, x: String(r.summary)
  }; });
  if (shop) { await shop.publish(items); await shop.publishCodes(await allCodes()); }
  return items.length;
}

// ---- discount codes ----
async function allCodes(): Promise<Record<string, ShopCode[]>> {
  const out: Record<string, ShopCode[]> = {};
  for (const r of (await (await db()).query(`SELECT k.*, ${IST("k.ends_at")} AS u FROM organiser_codes k JOIN events e ON e.id = k.event_id WHERE e.lifecycle_status = 'PUBLISHED' AND e.ends_at > NOW()`)).rows)
    (out[String(r.event_id)] ??= []).push({ c: String(r.code), k: r.kind, v: r.value, ...(r.max_uses ? { max: r.max_uses } : {}), ...(r.u ? { u: String(r.u) } : {}), ...(r.types_json?.length ? { ty: r.types_json } : {}) });
  return out;
}
export async function saveCode(orgId: string, eventId: string, raw: Record<string, unknown>, actor: Actor): Promise<void> {
  const code = String(raw.code ?? "").trim().toUpperCase(), kind = raw.kind === "R" ? "R" : "P", value = Number(raw.value ?? 0), max = raw.max ? Number(raw.max) : null, until = String(raw.until ?? ""), types = Array.isArray(raw.types) ? raw.types.map(String) : [];
  if (!/^[A-Z0-9_-]{3,20}$/.test(code)) throw new Error("A code has 3 to 20 letters or numbers, for example FRIENDS20.");
  if (!Number.isInteger(value) || value < 0 || (kind === "P" && value > 100) || value > 50_000) throw new Error(kind === "P" ? "Please type a discount from 0 to 100 percent." : "Please type the discount in whole rupees.");
  if (max !== null && (!Number.isInteger(max) || max < 1 || max > 5000)) throw new Error("Please type how many times the code works.");
  if (until && !/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(until)) throw new Error("Please choose the last day of the code.");
  const pool = await db(), tiers = (await pool.query("SELECT t.id, t.hidden FROM ticket_tiers t JOIN events e ON e.id = t.event_id WHERE e.id = $1 AND e.organization_id = $2 AND e.lifecycle_status <> 'CANCELLED'", [eventId, orgId])).rows.map((r) => ({ id: tierKey(String(r.id), eventId), hidden: Boolean(r.hidden) }));
  if (!tiers.length) throw new Error("Event not found.");
  if (types.some((t) => !tiers.some((x) => x.id === t))) throw new Error("This ticket type is not in the event any more.");
  if (value === 0 && !tiers.some((t) => t.hidden && (!types.length || types.includes(t.id)))) throw new Error("Please type a discount. 0 works only for a code that opens a hidden ticket.");
  if ((await pool.query("SELECT COUNT(*)::int AS n FROM organiser_codes WHERE event_id = $1", [eventId])).rows[0].n >= 50) throw new Error("50 codes are the most for one event.");
  const r = await pool.query("INSERT INTO organiser_codes (id, organization_id, event_id, code, kind, value, max_uses, ends_at, types_json) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT (event_id, code) DO NOTHING", [`cd_${crypto.randomUUID().slice(0, 12)}`, orgId, eventId, code, kind, value, max, until ? toUtc(until) : null, JSON.stringify(types)]);
  if (!r.rowCount) throw new Error("This code is already there.");
  await recordAuditLog({ actorUserId: actor.id, actorEmail: actor.email, actorRole: actor.role, action: "CODE_MADE", targetType: "event", targetId: eventId, afterJson: { code, kind, value, max } });
  await publishOrganiserEvents();
}
export async function removeCode(orgId: string, id: string): Promise<void> {
  if (!(await (await db()).query("DELETE FROM organiser_codes WHERE id = $1 AND organization_id = $2", [id, orgId])).rowCount) throw new Error("Code not found.");
  await publishOrganiserEvents();
}
export interface CodeRow { id: string; code: string; kind: "P" | "R"; value: number; max: number | null; until: string | null; types: string[]; used: number; tickets: number; off: number; sales: number }
export async function listCodes(orgId: string, eventId: string): Promise<CodeRow[]> {
  return (await (await db()).query(`SELECT k.*, ${IST("k.ends_at")} AS u, COALESCE(o.n,0)::int AS used, COALESCE(o.q,0)::int AS tickets, COALESCE(o.off,0)::int AS off, COALESCE(o.inr,0)::int AS inr FROM organiser_codes k
    LEFT JOIN (SELECT event_id, promo, COUNT(*) AS n, SUM(qty) AS q, SUM(off_inr) AS off, SUM(tickets_inr) AS inr FROM market_orders WHERE refund_state = 'NONE' AND NOT is_test GROUP BY 1,2) o ON o.event_id = k.event_id AND o.promo = k.code
    WHERE k.organization_id = $1 AND k.event_id = $2 ORDER BY k.created_at DESC`, [orgId, eventId])).rows.map((r) => ({ id: String(r.id), code: String(r.code), kind: r.kind, value: r.value, max: r.max_uses, until: r.u, types: r.types_json ?? [], used: r.used, tickets: r.tickets, off: r.off, sales: r.inr }));
}

export async function listOrganiserEvents(orgId: string) {
  const r = await (await db()).query(
    `SELECT e.id, e.slug, e.title, e.lifecycle_status, e.artwork_url, e.venue_name, e.city_slug, e.summary, e.shop_category, v.address, ${TIERS},
       to_char(e.starts_at AT TIME ZONE 'Asia/Kolkata','YYYY-MM-DD"T"HH24:MI') AS s, to_char(e.ends_at AT TIME ZONE 'Asia/Kolkata','YYYY-MM-DD"T"HH24:MI') AS x, e.date_label, e.ends_at < NOW() AS over, e.extra_json, (SELECT COUNT(*)::int FROM organiser_codes k WHERE k.event_id = e.id) AS codes,
       (SELECT jsonb_object_agg(k, n) FROM (SELECT COALESCE(o.type_id,'') AS k, SUM(o.qty)::int AS n FROM market_orders o WHERE o.event_id = e.id AND o.refund_state = 'NONE' AND NOT o.is_test GROUP BY 1) z) AS sold_by,
       (SELECT COALESCE(SUM(o.tickets_inr),0)::int FROM market_orders o WHERE o.event_id = e.id AND o.refund_state = 'NONE' AND NOT o.is_test) AS money
     FROM events e JOIN venues v ON v.slug = e.venue_slug WHERE e.organization_id = $1 ORDER BY e.starts_at DESC LIMIT 100`, [orgId]);
  return r.rows.map((e) => {
    const soldBy = (e.sold_by ?? {}) as Record<string, number>, types = ((e.tiers ?? []) as TierRow[]).map((t) => { const id = tierKey(t.id, String(e.id)); return { id, name: t.name, price: t.price_inr, buyerPays: buyerPrice(t.price_inr), tickets: t.total_quota, admits: t.admits, sold: soldBy[id] ?? 0, from: t.f ?? "", until: t.u ?? "", min: t.min, max: t.max, hidden: t.hidden, after: ((e.tiers ?? []) as TierRow[]).find((y) => t.af && tierKey(y.id, String(e.id)) === t.af)?.name ?? "", perks: t.perks }; }), seen = types.filter((t) => !t.hidden), low = Math.min(...(seen.length ? seen : types).map((t) => t.price));
    return { id: String(e.id), slug: String(e.slug), title: String(e.title), status: String(e.lifecycle_status), photo: String(e.artwork_url ?? ""), photoId: String(e.artwork_url ?? "").split("/").pop() ?? "", venueName: String(e.venue_name), venueAddress: String(e.address), about: String(e.summary), category: String(e.shop_category ?? "party"), city: String(e.city_slug), types, price: low, buyerPays: buyerPrice(low), tickets: types.reduce((a, t) => a + t.tickets, 0), sold: Object.values(soldBy).reduce((a, n) => a + n, 0), money: e.money as number, over: Boolean(e.over), starts: String(e.s), ends: String(e.x), when: String(e.date_label), extras: readExtras(e.extra_json), codes: e.codes as number };
  });
}

/** Stops the sale for a while or starts it again. Tickets already sold stay valid. */
export async function pauseOrganiserEvent(orgId: string, eventId: string, on: boolean, actor: Actor): Promise<{ status: string }> {
  if (!on) await assertOrganiserApproved(orgId);
  const r = await (await db()).query("UPDATE events SET lifecycle_status = $3, updated_at = NOW() WHERE id = $1 AND organization_id = $2 AND lifecycle_status = $4 AND ($3 = 'PAUSED' OR COALESCE(sales_end, starts_at) > NOW())", [eventId, orgId, on ? "PAUSED" : "PUBLISHED", on ? "PUBLISHED" : "PAUSED"]);
  if (!r.rowCount) throw new Error(on ? "This event is not on sale." : "This event cannot go on sale any more.");
  await publishOrganiserEvents();
  await recordAuditLog({ actorUserId: actor.id, actorEmail: actor.email, actorRole: actor.role, action: on ? "EVENT_PAUSED" : "EVENT_RESUMED", targetType: "event", targetId: eventId });
  return { status: on ? "PAUSED" : "PUBLISHED" };
}

/** What the public event page shows on top of the usual fields. */
export async function getEventExtras(eventId: string): Promise<Extras & { refundText: string } | null> {
  const r = (await (await db()).query("SELECT extra_json FROM events WHERE id = $1 AND lifecycle_status IN ('PUBLISHED','PAUSED')", [eventId])).rows[0];
  if (!r) return null; const x = readExtras(r.extra_json); return { ...x, message: "", refundText: REFUND_TEXT[x.refund] };
}
