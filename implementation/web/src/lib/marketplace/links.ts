import crypto from "node:crypto";
import { recordAuditLog } from "../authStore.ts";
import { cleanSource, sourceKind, sourceName } from "../insights/ads.ts";
import { getCounter, getShopBridge } from "./bridge.ts";
import { db, type Actor } from "./organisers.ts";

export const CHANNELS = ["Instagram ad", "Facebook ad", "Google ad", "Instagram post or story", "WhatsApp group", "Promoter", "Influencer", "Other"] as const;
const SITE = "https://nightlifez.com";
export const linkUrl = (slug: string, code: string) => `${SITE}/events/${slug}?utm_content=${code}`;

export async function linkNames(orgId: string): Promise<Record<string, string>> {
  return Object.fromEntries((await (await db()).query("SELECT code, name FROM organiser_links WHERE organization_id = $1 UNION ALL SELECT 'ad-' || a.id, 'Instagram ad for ' || e.title FROM organiser_ads a JOIN events e ON e.id = a.event_id WHERE a.organization_id = $1", [orgId])).rows.map((r) => [String(r.code), String(r.name)]));
}
/**
 * Every source of visitors and buyers, found by itself: Meta ads, Google ads, ads we run, special links, Instagram, search, direct.
 * Visitors of the last 30 days; tickets and money since the start.
 */
export interface SourceRow { src: string; name: string; kind: ReturnType<typeof sourceKind>; events: string; visitors: number; booked: number; sent: number; orders: number; tickets: number; sales: number; spend: number; auto: boolean; url: string | null; /** a promoter: rupees for each ticket, and what he got already */ pay: number; paidOut: number }
export async function listSources(orgId: string, host: string | null, now = Date.now()): Promise<SourceRow[]> {
  const pool = await db(), days = [...Array(30).keys()].map((i) => new Date(now + 330 * 6e4 - i * 864e5).toISOString().slice(0, 10));
  const [l, ev, paid, typed, ads, visits, orders] = await Promise.all([
    pool.query("SELECT l.*, e.slug, e.title FROM organiser_links l JOIN events e ON e.id = l.event_id WHERE l.organization_id = $1 LIMIT 200", [orgId]),
    pool.query("SELECT slug, title FROM events WHERE organization_id = $1", [orgId]),
    pool.query("SELECT COALESCE(src,'') AS src, COUNT(*)::int AS o, SUM(qty)::int AS n, SUM(tickets_inr)::int AS inr, STRING_AGG(DISTINCT event_name, ', ') AS ev FROM market_orders WHERE organization_id = $1 AND refund_state = 'NONE' AND NOT is_test GROUP BY 1", [orgId]),
    pool.query("SELECT src, spend_inr FROM organiser_spend WHERE organization_id = $1", [orgId]),
    pool.query("SELECT a.id, a.spend_inr, e.title FROM organiser_ads a JOIN events e ON e.id = a.event_id WHERE a.organization_id = $1", [orgId]),
    getCounter(host)?.visits(days).catch(() => []) ?? [], getShopBridge()?.orders().catch(() => []) ?? []
  ]);
  const mine = new Map(ev.rows.map((e) => [`/events/${e.slug}`, String(e.title)])), rows = new Map<string, SourceRow>(), links = new Map(l.rows.map((r) => [String(r.code), r])), ad = new Map(ads.rows.map((a) => [`ad-${a.id}`, a])), spent = new Map(typed.rows.map((r) => [String(r.src), r.spend_inr as number]));
  const row = (raw: string): SourceRow => { const c = cleanSource(raw), k = sourceKind(c), k2 = sourceName(c).includes(" · ") ? "nightlifez" : k === "Link" && !links.has(c) ? "other-link" : c, was = rows.get(k2); if (was) return was;
    const link = links.get(c), a = ad.get(c), x: SourceRow = { src: k2, name: link ? String(link.name) : a ? `Instagram ad for ${a.title}` : k2 === "nightlifez" ? "NIGHTLIFEZ website and ads" : k2 === "other-link" ? "A deleted link" : sourceName(c), kind: k2 === c ? k : "Free", events: link ? String(link.title) : "", visitors: 0, booked: 0, sent: 0, orders: 0, tickets: 0, sales: 0, spend: a ? Math.round(Number(a.spend_inr) * 1.18) : link ? link.spend_inr : spent.get(c) ?? 0, auto: Boolean(a), pay: link?.pay_inr ?? 0, paidOut: link?.paid_out_inr ?? 0, url: link ? linkUrl(String(link.slug), c) : null };
    rows.set(k2, x); return x; };
  for (const c of links.keys()) row(c);
  for (const v of visits) { const p = v.p.find((q) => mine.has(q)) ?? (v.fp && mine.has(v.fp) ? v.fp : null); if (!p) continue; const r = row(v.s); r.visitors++; if (v.fp && mine.has(v.fp)) r.booked++; }
  for (const o of orders) if (o.oid === orgId && !o.kind && !o.test && o.wa) row(o.src ?? "").sent++;
  for (const p of paid.rows) { const r = row(String(p.src)); r.orders += p.o; r.tickets += p.n; r.sales += p.inr; r.events ||= String(p.ev ?? "").slice(0, 80); }
  return [...rows.values()].sort((x, y) => y.sales - x.sales || y.tickets - x.tickets || y.visitors - x.visitors);
}
export async function makeLink(orgId: string, raw: Record<string, unknown>, actor: Actor): Promise<{ code: string; url: string }> {
  const name = String(raw.name ?? "").trim().slice(0, 40), channel = String(raw.channel ?? "");
  if (name.length < 2) throw new Error("Please give the link a name, for example Reel 1.");
  if (!(CHANNELS as readonly string[]).includes(channel)) throw new Error("Please choose where you will use the link.");
  const pool = await db(), e = (await pool.query("SELECT slug FROM events WHERE id = $1 AND organization_id = $2", [raw.eventId, orgId])).rows[0];
  const pay = Number(raw.pay ?? 0); if (!Number.isInteger(pay) || pay < 0 || pay > 10_000) throw new Error("Please type the promoter's money for each ticket in whole rupees.");
  if (!e) throw new Error("Please choose your event.");
  if ((await pool.query("SELECT COUNT(*)::int AS n FROM organiser_links WHERE organization_id = $1", [orgId])).rows[0].n >= 200) throw new Error("200 links are the most. Please delete old ones first.");
  const code = `l${crypto.randomBytes(5).toString("hex")}`;
  await pool.query("INSERT INTO organiser_links (code, organization_id, event_id, name, channel, pay_inr) VALUES ($1,$2,$3,$4,$5,$6)", [code, orgId, raw.eventId, name, channel, pay]);
  await recordAuditLog({ actorUserId: actor.id, actorEmail: actor.email, actorRole: actor.role, action: "ORGANISER_LINK_MADE", targetType: "organization", targetId: orgId, afterJson: { code, name, channel } });
  return { code, url: linkUrl(String(e.slug), code) };
}
export async function setSpend(orgId: string, code: string, spend: unknown): Promise<void> {
  const n = Number(spend);
  if (!Number.isInteger(n) || n < 0 || n > 10_000_000) throw new Error("Please type the money spent in whole rupees.");
  if (/^l[0-9a-f]{10}$/.test(code)) { if (!(await (await db()).query("UPDATE organiser_links SET spend_inr = $3 WHERE code = $1 AND organization_id = $2", [code, orgId, n])).rowCount) throw new Error("Link not found."); return; }
  if (!/^[mg]-[a-z0-9-]{1,36}$|^google-ad$|^instagram$/.test(code)) throw new Error("This source has no cost.");
  await (await db()).query("INSERT INTO organiser_spend (organization_id, src, spend_inr) VALUES ($1,$2,$3) ON CONFLICT (organization_id, src) DO UPDATE SET spend_inr = $3", [orgId, code, n]);
}
/** The organiser paid his promoter from his own UPI app and notes it here. We never touch this money. */
export async function paidPromoter(orgId: string, code: string, amount: unknown, actor: Actor): Promise<void> {
  const n = Number(amount); if (!Number.isInteger(n) || n < 1 || n > 1_000_000) throw new Error("Please type the amount in whole rupees.");
  if (!(await (await db()).query("UPDATE organiser_links SET paid_out_inr = paid_out_inr + $3 WHERE code = $1 AND organization_id = $2 AND pay_inr > 0", [code, orgId, n])).rowCount) throw new Error("Promoter not found.");
  await recordAuditLog({ actorUserId: actor.id, actorEmail: actor.email, actorRole: actor.role, action: "PROMOTER_PAID", targetType: "organization", targetId: orgId, afterJson: { code, n } });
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
  let meta = String(raw.meta ?? "").replace(/\s/g, ""), google = String(raw.google ?? "").replace(/\s/g, "").toUpperCase(), label = String(raw.label ?? "").trim();
  if (typeof raw.paste === "string") { // the whole code from Meta or Google, or only the number: we find what we need in it
    const x = raw.paste, was = await getTags(orgId), m = /fbq\(\s*['"]init['"]\s*,\s*['"](\d{10,20})['"]/.exec(x)?.[1] ?? /facebook\.com\/tr\?id=(\d{10,20})/.exec(x)?.[1] ?? /(?<![\d-])(\d{14,20})(?!\d)/.exec(x)?.[1], send = /(AW-\d{6,15})\/([\w-]{6,40})/i.exec(x), g = send?.[1] ?? /\b(AW-\d{6,15}|G-[A-Z0-9]{6,14}|GT-[A-Z0-9]{6,14})\b/i.exec(x)?.[1];
    if (!m && !g) throw new Error("We found no Meta pixel and no Google tag in this text. Please copy the whole code again.");
    meta = m ?? was.meta; google = (g ?? was.google).toUpperCase(); label = send?.[2] ?? (g && g.toUpperCase() !== was.google ? "" : was.label);
  }
  const both = /^(AW-\d+)\/([\w-]+)$/i.exec(String(raw.google ?? "").trim()); if (both) { google = both[1]!.toUpperCase(); label = both[2]!; }
  if (meta && !/^\d{10,20}$/.test(meta)) throw new Error("The Meta pixel is only a number, for example 1234567890123456.");
  if (google && !/^(AW-\d{6,15}|G-[A-Z0-9]{6,14}|GT-[A-Z0-9]{6,14})$/.test(google)) throw new Error("The Google tag starts with AW- or G-, for example AW-1234567890.");
  if (label && !/^[\w-]{6,40}$/.test(label)) throw new Error("This Google conversion label does not look right.");
  if (label && !google.startsWith("AW-")) throw new Error("A conversion label needs a Google Ads tag that starts with AW-.");
  await (await db()).query("INSERT INTO organiser_tracking (organization_id, meta_pixel, google_tag, google_label) VALUES ($1,$2,$3,$4) ON CONFLICT (organization_id) DO UPDATE SET meta_pixel = $2, google_tag = $3, google_label = $4, updated_at = NOW()", [orgId, meta || null, google || null, label || null]);
  await recordAuditLog({ actorUserId: actor.id, actorEmail: actor.email, actorRole: actor.role, action: "ORGANISER_TRACKING_SAVED", targetType: "organization", targetId: orgId, afterJson: { meta: Boolean(meta), google: Boolean(google) } });
  return { meta, google, label };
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
