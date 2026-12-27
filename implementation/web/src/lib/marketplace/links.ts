import crypto from "node:crypto";
import { recordAuditLog } from "../authStore.ts";
import { getCounter, getShopBridge } from "./bridge.ts";
import { db, type Actor } from "./organisers.ts";

export const CHANNELS = ["Instagram ad", "Facebook ad", "Google ad", "Instagram post or story", "WhatsApp group", "Influencer", "Other"] as const;
export interface LinkRow { code: string; name: string; channel: string; eventId: string; event: string; url: string; spend: number; visitors: number; booked: number; sent: number; tickets: number; sales: number }
const SITE = "https://nightlifez.com";
export const linkUrl = (slug: string, code: string) => `${SITE}/events/${slug}?utm_content=${code}`;

export async function linkNames(orgId: string): Promise<Record<string, string>> {
  return Object.fromEntries((await (await db()).query("SELECT code, name FROM organiser_links WHERE organization_id = $1", [orgId])).rows.map((r) => [String(r.code), String(r.name)]));
}
/** Every link with what it brought: visitors of the last 30 days, and all paid tickets since the link was made. */
export async function listLinks(orgId: string, host: string | null, now = Date.now()): Promise<LinkRow[]> {
  const pool = await db();
  const [l, paid] = await Promise.all([
    pool.query("SELECT l.*, e.slug, e.title FROM organiser_links l JOIN events e ON e.id = l.event_id WHERE l.organization_id = $1 ORDER BY l.created_at DESC LIMIT 200", [orgId]),
    pool.query("SELECT src, SUM(qty)::int AS n, SUM(tickets_inr)::int AS inr FROM market_orders WHERE organization_id = $1 AND src IS NOT NULL AND refund_state = 'NONE' AND NOT is_test GROUP BY src", [orgId])
  ]);
  if (!l.rowCount) return [];
  const days = [...Array(30).keys()].map((i) => new Date(now + 330 * 6e4 - i * 864e5).toISOString().slice(0, 10));
  const [visits, orders] = await Promise.all([getCounter(host)?.visits(days).catch(() => []) ?? [], getShopBridge()?.orders().catch(() => []) ?? []]);
  const by = new Map(paid.rows.map((r) => [String(r.src), r]));
  return l.rows.map((r) => {
    const code = String(r.code), v = visits.filter((x) => x.s === code), o = orders.filter((x) => x.oid === orgId && x.src === code && !x.test);
    return { code, name: String(r.name), channel: String(r.channel), eventId: String(r.event_id), event: String(r.title), url: linkUrl(String(r.slug), code), spend: r.spend_inr as number, visitors: new Set(v.map((x) => x.v)).size, booked: v.filter((x) => x.f || x.o).length, sent: o.filter((x) => x.wa).length, tickets: by.get(code)?.n ?? 0, sales: by.get(code)?.inr ?? 0 };
  });
}
export async function makeLink(orgId: string, raw: Record<string, unknown>, actor: Actor): Promise<{ code: string; url: string }> {
  const name = String(raw.name ?? "").trim().slice(0, 40), channel = String(raw.channel ?? "");
  if (name.length < 2) throw new Error("Please give the link a name, for example Reel 1.");
  if (!(CHANNELS as readonly string[]).includes(channel)) throw new Error("Please choose where you will use the link.");
  const pool = await db(), e = (await pool.query("SELECT slug FROM events WHERE id = $1 AND organization_id = $2", [raw.eventId, orgId])).rows[0];
  if (!e) throw new Error("Please choose your event.");
  if ((await pool.query("SELECT COUNT(*)::int AS n FROM organiser_links WHERE organization_id = $1", [orgId])).rows[0].n >= 200) throw new Error("200 links are the most. Please delete old ones first.");
  const code = `l${crypto.randomBytes(5).toString("hex")}`;
  await pool.query("INSERT INTO organiser_links (code, organization_id, event_id, name, channel) VALUES ($1,$2,$3,$4,$5)", [code, orgId, raw.eventId, name, channel]);
  await recordAuditLog({ actorUserId: actor.id, actorEmail: actor.email, actorRole: actor.role, action: "ORGANISER_LINK_MADE", targetType: "organization", targetId: orgId, afterJson: { code, name, channel } });
  return { code, url: linkUrl(String(e.slug), code) };
}
export async function setSpend(orgId: string, code: string, spend: unknown): Promise<void> {
  const n = Number(spend);
  if (!Number.isInteger(n) || n < 0 || n > 10_000_000) throw new Error("Please type the money spent in whole rupees.");
  if (!(await (await db()).query("UPDATE organiser_links SET spend_inr = $3 WHERE code = $1 AND organization_id = $2", [code, orgId, n])).rowCount) throw new Error("Link not found.");
}
export async function removeLink(orgId: string, code: string): Promise<void> {
  if (!(await (await db()).query("DELETE FROM organiser_links WHERE code = $1 AND organization_id = $2", [code, orgId])).rowCount) throw new Error("Link not found.");
}

/** The organiser's own ad tags. They run only on his own event pages. */
export interface Tags { meta: string; google: string; label: string }
export async function getTags(orgId: string): Promise<Tags> {
  const r = (await (await db()).query("SELECT meta_pixel, google_tag, google_label FROM organiser_tracking WHERE organization_id = $1", [orgId])).rows[0];
  return { meta: String(r?.meta_pixel ?? ""), google: String(r?.google_tag ?? ""), label: String(r?.google_label ?? "") };
}
export async function saveTags(orgId: string, raw: Record<string, unknown>, actor: Actor): Promise<Tags> {
  const meta = String(raw.meta ?? "").replace(/\s/g, ""); let google = String(raw.google ?? "").replace(/\s/g, "").toUpperCase(), label = String(raw.label ?? "").trim();
  const both = /^(AW-\d+)\/([\w-]+)$/i.exec(String(raw.google ?? "").trim()); if (both) { google = both[1]!.toUpperCase(); label = both[2]!; }
  if (meta && !/^\d{10,20}$/.test(meta)) throw new Error("The Meta pixel is only a number, for example 1234567890123456.");
  if (google && !/^(AW-\d{6,15}|G-[A-Z0-9]{6,14}|GT-[A-Z0-9]{6,14})$/.test(google)) throw new Error("The Google tag starts with AW- or G-, for example AW-1234567890.");
  if (label && !/^[\w-]{6,40}$/.test(label)) throw new Error("This Google conversion label does not look right.");
  if (label && !google.startsWith("AW-")) throw new Error("A conversion label needs a Google Ads tag that starts with AW-.");
  await (await db()).query("INSERT INTO organiser_tracking (organization_id, meta_pixel, google_tag, google_label) VALUES ($1,$2,$3,$4) ON CONFLICT (organization_id) DO UPDATE SET meta_pixel = $2, google_tag = $3, google_label = $4, updated_at = NOW()", [orgId, meta || null, google || null, label || null]);
  await recordAuditLog({ actorUserId: actor.id, actorEmail: actor.email, actorRole: actor.role, action: "ORGANISER_TRACKING_SAVED", targetType: "organization", targetId: orgId, afterJson: { meta: Boolean(meta), google: Boolean(google) } });
  return { meta, google, label };
}
/** "Please run ads for my event": it shows in the owner's organiser page. */
export async function askForAds(orgId: string, raw: Record<string, unknown>): Promise<void> {
  const budget = Number(raw.budget), pool = await db();
  if (!Number.isInteger(budget) || budget < 100 || budget > 1_000_000) throw new Error("Please type your ad budget, at least ₹100.");
  if (!(await pool.query("SELECT 1 FROM events WHERE id = $1 AND organization_id = $2 AND lifecycle_status = 'PUBLISHED'", [raw.eventId, orgId])).rowCount) throw new Error("Please choose an event that is on sale.");
  if ((await pool.query("SELECT COUNT(*)::int AS n FROM organiser_requests WHERE organization_id = $1 AND status = 'OPEN'", [orgId])).rows[0].n >= 5) throw new Error("We already have your requests. We answer you on WhatsApp.");
  await pool.query("INSERT INTO organiser_requests (id, organization_id, event_id, budget_inr, note) VALUES ($1,$2,$3,$4,$5)", [`rq_${crypto.randomUUID().slice(0, 12)}`, orgId, raw.eventId, budget, String(raw.note ?? "").trim().slice(0, 300)]);
}

/** Who buys from this organiser: numbers only. Coming back is counted by phone number, which the organiser never sees. */
export async function customerSummary(orgId: string) {
  const pool = await db(), W = "organization_id = $1 AND refund_state = 'NONE' AND NOT is_test";
  const [t, a, e] = await Promise.all([
    pool.query(`WITH p AS (SELECT COALESCE(phone, code) AS k, COUNT(DISTINCT event_id) AS ev, SUM(tickets_inr)::int AS inr FROM market_orders WHERE ${W} GROUP BY 1) SELECT COUNT(*)::int AS buyers, COUNT(*) FILTER (WHERE ev > 1)::int AS back, COALESCE(ROUND(AVG(inr)),0)::int AS each FROM p`, [orgId]),
    pool.query(`SELECT COALESCE(gender,'Not given') AS g, CASE WHEN age IS NULL THEN 'age unknown' WHEN age < 26 THEN '21 to 25' WHEN age < 31 THEN '26 to 30' WHEN age < 36 THEN '31 to 35' ELSE '36 and above' END AS a, SUM(qty)::int AS n FROM market_orders WHERE ${W} GROUP BY 1,2 ORDER BY 3 DESC`, [orgId]),
    pool.query(`SELECT COALESCE(SUM(qty*admits),0)::int AS sold, COALESCE(SUM(checked_in),0)::int AS came FROM market_orders o JOIN events e ON e.id = o.event_id WHERE o.organization_id = $1 AND o.refund_state = 'NONE' AND NOT o.is_test AND e.ends_at < NOW()`, [orgId])
  ]);
  return { buyers: t.rows[0].buyers as number, back: t.rows[0].back as number, each: t.rows[0].each as number, groups: a.rows.map((r) => ({ name: `${{ Man: "Men", Woman: "Women" }[String(r.g)] ?? r.g}, ${r.a}`, people: r.n as number })), came: e.rows[0].came as number, sold: e.rows[0].sold as number };
}
