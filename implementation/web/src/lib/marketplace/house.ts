import { getShopBridge, type ShopItem } from "./bridge.ts";
import { HOUSE_ORG_ID } from "./config.ts";
import { ensureHouseOrg } from "./orders.ts";
import { tx } from "./organisers.ts";

const CAT: Record<string, string> = { meet: "meetups", party: "parties", club: "nightlife", trips: "experiences", games: "meetups", fun: "workshops", music: "concerts", comedy: "comedy" };
const CITY: Record<string, string> = { Chennai: "chennai", Hyderabad: "hyderabad", Coimbatore: "coimbatore", Kochi: "kochi" };
/** "ABV Artisanal Bier Village + 2 more" for nights at different places. */
function placeName(x: ShopItem): string {
  const v = [...new Set((x.nights ?? []).map((n) => n.v).filter((s): s is string => Boolean(s)))];
  return (v.length > 1 ? `${v[0]} + ${v.length - 1} more` : v[0] ?? (x.pass ? "Place confirmed before you pay" : x.place)).slice(0, 80);
}
const PHOTO = "https://pay.nightlifez.com/qr/"; // served by the assistant, so photos keep working whichever site is on nightlifez.com
/**
 * Brings NIGHTLIFEZ's own weekly list (the same one WhatsApp sells from) into this site's catalogue.
 * New items appear, changed prices follow, and items that left the list stop showing. Organisers' events are not touched.
 */
export async function syncHouseCatalogue(): Promise<{ shown: number; removed: number; changed: number }> {
  const shop = getShopBridge();
  if (!shop) return { shown: 0, removed: 0, changed: 0 };
  const items = (await shop.list()).filter((x) => !x.oid && (!x.hidden || x.city || x.test));
  if (items.length === 0) return { shown: 0, removed: 0, changed: 0 }; // an empty answer is a fault, never a reason to clear the site
  return tx(async (c) => {
    await c.query("SELECT pg_advisory_xact_lock(hashtext('market:house'))");
    await ensureHouseOrg(c);
    // events the autopilot shows first, because more visitors book there
    const front = new Set<string>(); try { for (const s of JSON.parse(String((await c.query("SELECT value FROM market_settings WHERE key = 'bi_front'")).rows[0]?.value ?? "[]")) as string[]) front.add(s); } catch { /* no list yet */ }
    const ids: string[] = [], rows = items.map((x) => ({ ...row(x), big: Boolean(x.theme) || front.has(x.slug) })).filter((r) => { if (ids.includes(r.id)) return false; ids.push(r.id); return true; });
    const j = JSON.stringify(rows), R = "jsonb_to_recordset($1::jsonb) AS r(id TEXT, slug TEXT, title TEXT, cat TEXT, place TEXT, vname TEXT, city TEXT, starts TIMESTAMPTZ, ends TIMESTAMPTZ, label TEXT, art TEXT, about TEXT, price INT, stock INT, big BOOLEAN, vis TEXT, by TEXT, solo BOOLEAN)";
    await c.query(`INSERT INTO venues (slug, name, city_slug, address, headline, summary, open_status_label, timings_json, facilities_json, sections_json, organization_id, approval_status)
      SELECT 'n-' || id, vname, city, place, vname, place, '', '[]', '[]', '[]', $2, 'APPROVED' FROM ${R} ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name, city_slug = EXCLUDED.city_slug, address = EXCLUDED.address, headline = EXCLUDED.headline, summary = EXCLUDED.summary`, [j, HOUSE_ORG_ID]);
    // Only rows that really differ are written, so the pages are refreshed only after a real change.
    const ev = await c.query(`INSERT INTO events (id, slug, title, category, city_slug, venue_slug, venue_name, starts_at, ends_at, date_label, artwork_url, age_limit, organizer_name, organizer_rating, organizer_tenure, summary, highlights_json, facilities_json, policies_json, lineup_json, sales_timeline_json, active_phase, accent_color, organization_id, lifecycle_status, visibility, is_featured, extra_json, updated_at)
      SELECT id, slug, title, cat, city, 'n-' || id, vname, starts, ends, label, art, '21+', by, 100, CASE WHEN by = 'NIGHTLIFEZ' THEN 'NIGHTLIFEZ' ELSE 'Listed by NIGHTLIFEZ' END, about, '[]', '[]', '["21+ only. Please carry a valid ID.","Full refund if the event is cancelled."]', '[]', '[]', 'GENERAL_SALE', '#1f4fe0', $2, 'PUBLISHED', vis, big, CASE WHEN solo THEN '{}'::jsonb ELSE '{"crew":false}'::jsonb END, NOW() FROM ${R}
      ON CONFLICT (id) DO UPDATE SET slug = EXCLUDED.slug, title = EXCLUDED.title, category = EXCLUDED.category, city_slug = EXCLUDED.city_slug, venue_name = EXCLUDED.venue_name, organizer_name = EXCLUDED.organizer_name, organizer_tenure = EXCLUDED.organizer_tenure, starts_at = EXCLUDED.starts_at, ends_at = EXCLUDED.ends_at, date_label = EXCLUDED.date_label, artwork_url = EXCLUDED.artwork_url, summary = EXCLUDED.summary, lifecycle_status = 'PUBLISHED', visibility = EXCLUDED.visibility, is_featured = EXCLUDED.is_featured, extra_json = EXCLUDED.extra_json, updated_at = NOW()
      WHERE (events.slug, events.title, events.category, events.city_slug, events.venue_name, events.starts_at, events.ends_at, events.date_label, events.artwork_url, events.summary, events.lifecycle_status, events.visibility, events.is_featured, events.organizer_name, events.extra_json) IS DISTINCT FROM (EXCLUDED.slug, EXCLUDED.title, EXCLUDED.category, EXCLUDED.city_slug, EXCLUDED.venue_name, EXCLUDED.starts_at, EXCLUDED.ends_at, EXCLUDED.date_label, EXCLUDED.artwork_url, EXCLUDED.summary, 'PUBLISHED', EXCLUDED.visibility, EXCLUDED.is_featured, EXCLUDED.organizer_name, EXCLUDED.extra_json)`, [j, HOUSE_ORG_ID]);
    const ti = await c.query(`INSERT INTO ticket_tiers (id, event_id, section_id, name, description, price_inr, total_quota, remaining_quota, max_per_order, sales_phase)
      SELECT 't-' || id, id, 'ga', 'Entry pass', 'Entry pass', price, GREATEST(stock,1), stock, 4, 'GENERAL_SALE' FROM ${R} ON CONFLICT (id) DO UPDATE SET price_inr = EXCLUDED.price_inr, total_quota = EXCLUDED.total_quota, remaining_quota = EXCLUDED.remaining_quota
      WHERE (ticket_tiers.price_inr, ticket_tiers.total_quota, ticket_tiers.remaining_quota) IS DISTINCT FROM (EXCLUDED.price_inr, EXCLUDED.total_quota, EXCLUDED.remaining_quota)`, [j]);
    const gone = await c.query("UPDATE events SET lifecycle_status = 'PAUSED', updated_at = NOW() WHERE organization_id = $1 AND id LIKE 'nlz-%' AND lifecycle_status = 'PUBLISHED' AND NOT (id = ANY($2::text[]))", [HOUSE_ORG_ID, ids]);
    return { shown: rows.length, removed: gone.rowCount ?? 0, changed: (ev.rowCount ?? 0) + (ti.rowCount ?? 0) + (gone.rowCount ?? 0) };
  });
}
function row(x: ShopItem) {
  const first = x.nights?.[0]?.id.slice(0, 10) ?? x.iso ?? new Date().toISOString().slice(0, 10), start = x.start ?? `${first}T18:00`, s = new Date(`${start.length === 10 ? start + "T18:00" : start}:00+05:30`);
  return { id: `nlz-${x.slug}`, slug: x.slug, title: x.name, cat: CAT[x.cat] ?? "parties", place: x.place || "Bengaluru", vname: placeName(x), city: CITY[x.city ?? ""] ?? (x.town || "bengaluru"), starts: s.toISOString(), ends: new Date(s.getTime() + 5 * 36e5).toISOString(), label: x.date, art: x.pic ? `${PHOTO}${x.pic}-1.jpg` : (x.img ?? null), about: x.what || x.name, price: x.price, stock: x.nights ? x.nights.reduce((a, n) => a + n.left, 0) : (x.left ?? 0), big: !!x.theme, vis: x.test ? "UNLISTED" : "PUBLIC", by: x.by || "NIGHTLIFEZ", solo: !x.speed && !x.pass && !x.theme && (x.nights?.length ?? 0) <= 1 };
}

/**
 * Keeps the database small. Two days after its end an event we only listed is reduced to one line of history (name, city, place, date).
 * Organisers' events stay in their account with all sales; seven days after the end their photos are deleted.
 */
export async function tidyPastEvents(): Promise<{ history: number; photos: number }> {
  return tx(async (c) => {
    await c.query("CREATE TABLE IF NOT EXISTS event_history (id TEXT NOT NULL, title TEXT NOT NULL, city TEXT, place TEXT, starts_at TIMESTAMPTZ NOT NULL, by_name TEXT, PRIMARY KEY (id, starts_at))");
    const old = "organization_id = $1 AND id LIKE 'nlz-%' AND lifecycle_status <> 'PUBLISHED' AND COALESCE(ends_at, starts_at) < NOW() - INTERVAL '2 days' AND NOT EXISTS (SELECT 1 FROM market_orders m WHERE m.event_id = events.id) AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.event_id = events.id)";
    await c.query(`INSERT INTO event_history (id, title, city, place, starts_at, by_name) SELECT id, title, city_slug, venue_name, starts_at, organizer_name FROM events WHERE ${old} ON CONFLICT DO NOTHING`, [HOUSE_ORG_ID]);
    const gone = await c.query(`DELETE FROM events WHERE ${old} RETURNING venue_slug`, [HOUSE_ORG_ID]);
    if (gone.rowCount) await c.query("DELETE FROM venues v WHERE v.organization_id = $1 AND v.slug = ANY($2::text[]) AND NOT EXISTS (SELECT 1 FROM events e WHERE e.venue_slug = v.slug)", [HOUSE_ORG_ID, gone.rows.map((r) => r.venue_slug)]);
    // a photo that a newer event still shows is kept
    const over = "e.organization_id <> $1 AND COALESCE(e.ends_at, e.starts_at) < NOW() - INTERVAL '2 days'", kept = "NOT EXISTS (SELECT 1 FROM organizations g WHERE g.id = m.organization_id AND g.cover_artwork_url LIKE '%' || m.id) AND NOT EXISTS (SELECT 1 FROM organiser_settings s WHERE s.organization_id = m.organization_id AND s.settings_json::text LIKE '%' || m.id || '%') AND NOT EXISTS (SELECT 1 FROM organiser_ads a WHERE a.organization_id = m.organization_id AND a.ends_at > NOW() - INTERVAL '2 days' AND a.setup_json::text LIKE '%' || m.id || '%')"; // the cover, the venue and a running ad keep their photos
    const photos = await c.query(`DELETE FROM media_files m WHERE m.kind = 'EVENT' AND ${kept} AND EXISTS (SELECT 1 FROM events e WHERE ${over} AND e.organization_id = m.organization_id AND (e.artwork_url LIKE '%' || m.id OR e.extra_json->'gallery' ? m.id))
      AND NOT EXISTS (SELECT 1 FROM events e WHERE e.organization_id = m.organization_id AND NOT (${over}) AND (e.artwork_url LIKE '%' || m.id OR e.extra_json->'gallery' ? m.id)) RETURNING m.id`, [HOUSE_ORG_ID]);
    if (photos.rowCount) await c.query("UPDATE events e SET artwork_url = NULL, extra_json = CASE WHEN e.extra_json ? 'gallery' THEN jsonb_set(e.extra_json, '{gallery}', '[]') ELSE e.extra_json END WHERE EXISTS (SELECT 1 FROM unnest($1::text[]) g WHERE e.artwork_url LIKE '%' || g OR e.extra_json->'gallery' ? g)", [photos.rows.map((r) => r.id)]);
    // uploaded, but never used anywhere. A half-typed event is kept on the phone for 7 days, so its photo waits longer than that
    const loose = await c.query(`DELETE FROM media_files m WHERE m.kind = 'EVENT' AND m.created_at < NOW() - INTERVAL '8 days' AND ${kept} AND NOT EXISTS (SELECT 1 FROM events e WHERE e.organization_id = m.organization_id AND (e.artwork_url LIKE '%' || m.id OR e.extra_json->'gallery' ? m.id))`);
    return { history: gone.rowCount ?? 0, photos: (photos.rowCount ?? 0) + (loose.rowCount ?? 0) };
  });
}
