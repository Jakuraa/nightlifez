import crypto from "node:crypto";
import { recordAuditLog } from "../authStore.ts";
import { callBot, requireShopBridge } from "./bridge.ts";
import { AD_GST, AD_LANGS, type AdBrief, adsFor, GOALS, INTERESTS } from "./adtext.ts";
import { EVENT_CITIES } from "./events.ts";
import { ring } from "./bell.ts";
import { HOUSE_ORG_ID } from "./config.ts";
import { organiserBalance, tellOrganiser } from "./orders.ts";
import { db, tx, type Actor } from "./organisers.ts";

/**
 * "We run your Instagram ad": the organiser chooses event, days, area and budget, and pays (or takes it from his ticket money).
 * He answers a short brief first. When the money is here, the super admin reads the brief and says yes; from then on nobody has to
 * do anything: the campaign is made in our Meta account, spend and tickets are read back every hour, and money Meta did not spend goes back into his next settlement.
 */
export const AD_MIN = 300, AD_MAX = 25_000;
export type AdStatus = "WAITING" | "CHECKING" | "HELD" | "STARTING" | "RUNNING" | "DONE" | "STOPPED" | "REFUSED";
export interface AdRow { id: string; event: string; eventId: string; slug: string; paid: number; ads: number; payBy: string; status: AdStatus; note: string; spend: number; shown: number; reach: number; clicks: number; tickets: number; sales: number; starts: string; ends: string; text: string; city: string; km: number; organiser: string; orderCode: string | null; at: string; brief: AdBrief | null; photo: string; ageMin: number; ageMax: number; who: number; days: number }
/** Meta stops the whole ad account for such words, and our own ads with it. These wait for the owner. */
export const RISKY = /\b(alcohol|liquor|beer|whisky|whiskey|vodka|rum|wine|cocktails?|shots|booze|unlimited drinks|free drinks|hookah|sheesha|vape|smoke|weed|sex|sexy|hot girls?|escort|nude|strip|hook ?up|dating|gamble|casino|betting|poker|cash prize|guaranteed)\b/i;
const IST = (c: string) => `to_char(${c} AT TIME ZONE 'Asia/Kolkata','YYYY-MM-DD"T"HH24:MI')`;
const istNow = (ms = 0) => new Date(Date.now() + 330 * 6e4 + ms).toISOString().slice(0, 16);
const rs = (n: number) => `₹${n.toLocaleString("en-IN")}`;

export async function setting(key: string, fallback: string): Promise<string> { return String((await (await db()).query("SELECT value FROM market_settings WHERE key = $1", [key])).rows[0]?.value ?? fallback); }
/** Off unless the owner switches it on: without it every ad waits for his yes. (A new key, so the old automatic start does not carry over.) */
export const AUTO_KEY = "ads_without_approval";
export async function saveSetting(key: typeof AUTO_KEY, value: string, actor: Actor): Promise<void> {
  await (await db()).query("INSERT INTO market_settings (key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value = $2", [key, value]);
  await recordAuditLog({ actorUserId: actor.id, actorEmail: actor.email, actorRole: actor.role, action: "SETTING_CHANGED", targetType: "market_setting", targetId: key, afterJson: { value } });
}

const KMS = [20, 25, 40, 60];
/** The organiser's answers, cleaned. Only the city, the budget, the days and the text are a must. */
function readBrief(raw: Record<string, unknown>): AdBrief {
  const b = (raw.brief ?? {}) as Record<string, unknown>, s = (k: string, n: number) => String(b[k] ?? "").trim().slice(0, n), today = istNow().slice(0, 10), from = /^\d{4}-\d\d-\d\d$/.test(s("from", 10)) ? s("from", 10) : today;
  if (from > istNow(60 * 864e5).slice(0, 10)) throw new Error("Please choose a start within the next 60 days.");
  const cities = (Array.isArray(b.cities) ? b.cities : []).map((c: { id?: unknown; km?: unknown }) => ({ id: String(c?.id ?? ""), km: Number(c?.km) })).filter((c) => EVENT_CITIES.some((x) => x.id === c.id));
  if (cities.some((c) => !KMS.includes(c.km))) throw new Error("Please choose how far around the city.");
  if (cities.length > 5) throw new Error("5 cities are the most for one ad.");
  const instagram = s("instagram", 60).replace(/^.*instagram\.com\//i, "").replace(/^@/, "").replace(/[/?].*$/, "");
  if (instagram && !/^[A-Za-z0-9._]{2,30}$/.test(instagram)) throw new Error("This Instagram name does not look right.");
  if (b.collab && !instagram) throw new Error("Please type your Instagram name for the collab.");
  const picture = s("picture", 40); if (picture && !/^ev_[0-9a-f]{32}$/.test(picture)) throw new Error("Please add the ad photo again.");
  return { goal: GOALS.some(([g]) => g === b.goal) ? String(b.goal) : "tickets", from: from < today ? today : from, cities: cities.filter((c, i) => cities.findIndex((x) => x.id === c.id) === i), interests: (Array.isArray(b.interests) ? b.interests : []).map(String).filter((i) => INTERESTS.some((x) => x.id === i)).slice(0, 6), headline: s("headline", 40), picture, offer: s("offer", 120), notes: s("notes", 400), language: AD_LANGS.includes(s("language", 20)) ? s("language", 20) : "English", instagram, collab: Boolean(b.collab) };
}
/** The owner corrects the words before he says yes, or notes that the collab is sent. */
export async function editAd(id: string, raw: Record<string, unknown>, actor: Actor): Promise<void> {
  const pool = await db(), a = (await pool.query("SELECT status, setup_json FROM organiser_ads WHERE id = $1", [id])).rows[0]; if (!a) throw new Error("Ad not found.");
  const x = a.setup_json as { text: string; brief?: AdBrief };
  if (raw.collabDone) { if (x.brief) x.brief.collabDone = true; }
  else {
    if (!["WAITING", "CHECKING", "HELD"].includes(a.status)) throw new Error("This ad has started already.");
    const text = String(raw.text ?? "").trim(), headline = String(raw.headline ?? "").trim().slice(0, 40);
    if (text.length < 20 || text.length > 500) throw new Error("The ad text needs 20 to 500 letters.");
    x.text = text; if (x.brief) x.brief.headline = headline;
  }
  await pool.query("UPDATE organiser_ads SET setup_json = $2 WHERE id = $1", [id, JSON.stringify(x)]);
  await recordAuditLog({ actorUserId: actor.id, actorEmail: actor.email, actorRole: actor.role, action: raw.collabDone ? "AD_COLLAB_SENT" : "AD_EDITED", targetType: "organiser_ad", targetId: id });
}

export async function orderAd(orgId: string, raw: Record<string, unknown>, actor: Actor): Promise<{ id: string; pay?: { url: string; total: number }; status: AdStatus }> {
  const brief = readBrief(raw), paid = Number(raw.budget), days = Number(raw.days), km = Number(raw.km ?? 25), ageMin = Number(raw.ageMin ?? 21), ageMax = Number(raw.ageMax ?? 40), text = String(raw.text ?? "").trim(), payBy = raw.payBy === "SALES" ? "SALES" : "UPI", who = String(raw.who ?? "all");
  if (!Number.isInteger(paid) || paid < AD_MIN || paid > AD_MAX) throw new Error(`Please choose a budget from ${rs(AD_MIN)} to ${rs(AD_MAX)}.`);
  if (!Number.isInteger(days) || days < 1 || days > 30) throw new Error("Please choose 1 to 30 days.");
  if (paid / days < 100) throw new Error(`${days} days need at least ${rs(days * 100)}. Please choose fewer days or a bigger budget.`);
  if (![20, 25, 40, 60].includes(km)) throw new Error("Please choose the area.");
  if (!Number.isInteger(ageMin) || ageMin < 21 || ageMax > 65 || ageMax < ageMin + 3) throw new Error("Please choose an age group from 21 up.");
  if (text.length < 20 || text.length > 500) throw new Error("The ad text needs 20 to 500 letters.");
  if (/https?:|www\.|wa\.me|\d{10}/i.test(`${text} ${brief.headline}`)) throw new Error("Please leave out links and phone numbers. The button opens your event page.");
  const pool = await db(), e = (await pool.query(`SELECT e.id, e.title, e.slug, e.city_slug, e.artwork_url, ${IST("COALESCE(e.sales_end, e.starts_at)")} AS close, g.name AS org, g.approval_status FROM events e JOIN organizations g ON g.id = e.organization_id WHERE e.id = $1 AND e.organization_id = $2 AND e.lifecycle_status = 'PUBLISHED' AND COALESCE(e.sales_end, e.starts_at) > NOW()`, [raw.eventId, orgId])).rows[0];
  if (!e) throw new Error("Please choose an event that is on sale.");
  if (e.approval_status !== "APPROVED") throw new Error("Your account must be approved first.");
  if (brief.picture && !(await pool.query("SELECT 1 FROM media_files WHERE id = $1 AND organization_id = $2 AND kind = 'EVENT'", [brief.picture, orgId])).rowCount) throw new Error("Please add the ad photo again.");
  const soon = istNow(20 * 6e4), start = `${brief.from}T09:00` > soon ? `${brief.from}T09:00` : soon, wish = new Date(Date.parse(`${start}:00Z`) + days * 864e5).toISOString().slice(0, 16), end = wish < e.close ? wish : String(e.close);
  if (Date.parse(`${end}:00Z`) - Date.parse(`${start}:00Z`) < 24 * 36e5) throw new Error("An ad needs at least 24 hours before booking closes.");
  if ((await pool.query("SELECT COUNT(*)::int AS n FROM organiser_ads WHERE organization_id = $1 AND status IN ('WAITING','CHECKING','HELD','STARTING')", [orgId])).rows[0].n >= 5) throw new Error("5 ads are waiting already. Please finish them first.");
  const id = crypto.randomBytes(4).toString("hex"), setup = { text, km, ageMin, ageMax, gender: who === "women" ? 2 : who === "men" ? 1 : 0, days, city: String(e.city_slug), brief: { ...brief, cities: brief.cities.length ? brief.cities : [{ id: String(e.city_slug), km }] } };
  const status: AdStatus = payBy === "SALES" ? "CHECKING" : "WAITING";
  await tx(async (c) => {
    await c.query("SELECT pg_advisory_xact_lock(hashtext('market:payouts'))");
    if (payBy === "SALES") { const b = await organiserBalance(orgId); if (b.sure < paid) throw new Error(`You have ${rs(b.sure)} of settled ticket money. Please pay by UPI or choose a smaller budget.`); }
    await c.query("INSERT INTO organiser_ads (id, organization_id, event_id, paid_inr, ads_inr, pay_by, setup_json, status, starts_at, ends_at, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)", [id, orgId, e.id, paid, adsFor(paid), payBy, JSON.stringify(setup), status, new Date(`${start}:00+05:30`), new Date(`${end}:00+05:30`), actor.id]);
    if (payBy === "SALES") await c.query("INSERT INTO organiser_adjustments (id, organization_id, amount_inr, reason, ref) VALUES ($1,$2,$3,$4,$5)", [`adj_${id}`, orgId, -paid, `Instagram ad for ${e.title}`, `ad:${id}`]);
    await recordAuditLog({ actorUserId: actor.id, actorEmail: actor.email, actorRole: actor.role, action: "AD_ORDERED", targetType: "organiser_ad", targetId: id, afterJson: { paid, payBy, days, km } }, c);
  });
  if (payBy === "SALES") { await runAds(); return { id, status: (await pool.query("SELECT status FROM organiser_ads WHERE id = $1", [id])).rows[0].status as AdStatus }; }
  const o = await requireShopBridge().placeAd({ id, oid: orgId, org: String(e.org), name: String(e.title), total: paid });
  if ("error" in o) { await pool.query("DELETE FROM organiser_ads WHERE id = $1", [id]); throw new Error(o.error); }
  await pool.query("UPDATE organiser_ads SET order_code = $2 WHERE id = $1", [id, o.code]);
  return { id, status, pay: { total: o.total, url: `https://wa.me/919360403302?text=${encodeURIComponent(`Hi NIGHTLIFEZ, my ad budget for ${e.title}\nTotal: ${rs(o.total)}\nOrder: ${o.code}`)}` } };
}

const PLACE: Record<string, string> = { bengaluru: "Bangalore", "new-delhi": "New Delhi", gurugram: "Gurgaon" };
/** Starts every ad whose money is really here. Safe to run any number of times. */
export async function runAds(force: string | null = null): Promise<number> {
  const pool = await db(), auto = (await setting(AUTO_KEY, "off")) === "on";
  const l = (await pool.query(
    `SELECT a.*, ${IST("a.ends_at")} AS e, ${IST("a.starts_at")} AS s, e.title, e.slug, e.artwork_url, e.lifecycle_status, g.approval_status, m.bank_matched_at FROM organiser_ads a JOIN events e ON e.id = a.event_id JOIN organizations g ON g.id = a.organization_id LEFT JOIN market_orders m ON m.code = a.order_code
     WHERE a.status IN ('CHECKING','STARTING','HELD') AND (a.pay_by = 'SALES' OR m.bank_matched_at IS NOT NULL) ORDER BY a.created_at LIMIT 20`)).rows;
  let n = 0;
  for (const a of l) {
    const mine = force === a.id, x = a.setup_json as { text: string; km: number; ageMin: number; ageMax: number; gender: number; days: number; city: string; brief?: AdBrief };
    if (a.status === "HELD" && !mine) continue;
    if (a.lifecycle_status !== "PUBLISHED" || a.approval_status !== "APPROVED" || new Date(a.ends_at).getTime() < Date.now() + 12 * 36e5) { await finish(String(a.id), "REFUSED", "The event is not on sale any more, or it is too close. Your money goes back into your next settlement."); continue; }
    const hold = mine ? "" : !auto ? "Our team reads your ad now, usually within a few hours" : RISKY.test(`${a.title} ${x.text} ${x.brief?.headline ?? ""}`) ? "Our team checks the words of this ad first" : a.tries >= 6 ? String(a.note) || "Our team looks at it" : "";
    if (hold) {
      const h = await pool.query("UPDATE organiser_ads SET status = 'HELD', note = $2 WHERE id = $1 AND status <> 'HELD'", [a.id, hold]);
      // the owner hears it once, in his own chat
      if (h.rowCount) await ring(HOUSE_ORG_ID, "money", "📣 A paid ad waits for your yes", `${a.title}, budget ${rs(a.paid_inr)}`, "/admin#ads", `ad:${a.id}`);
      if (h.rowCount) await callBot("__asks", "toOwner", `📣 A paid ad waits for your yes.\n\n${a.title}, budget ${rs(a.paid_inr)}\n${x.brief?.headline ?? ""}\n\nRead it and tap Approve: https://nightlifez.com/admin#ads`).catch((e) => console.warn("[ads] owner note", e instanceof Error ? e.message : e));
      continue;
    }
    // one runner at a time: the row is taken before Meta is asked
    if (!(await pool.query("UPDATE organiser_ads SET status = 'STARTING', tries = tries + 1, checked_at = NOW() WHERE id = $1 AND (status <> 'STARTING' OR checked_at < NOW() - INTERVAL '3 minutes')", [a.id])).rowCount) continue;
    const now = istNow(10 * 6e4), start = a.s > now ? String(a.s) : now, picture = new URL(x.brief?.picture ? `/api/media/${x.brief.picture}` : String(a.artwork_url), "https://nightlifez.com").href, town = (id: string) => PLACE[id] ?? id.replace(/-/g, " ").replace(/\b[a-z]/g, (c) => c.toUpperCase()), b = x.brief;
    const r = await callBot<{ ok: boolean; campaign?: string; error?: string; rights?: boolean }>("__ads", "launchAd", { id: String(a.id), title: String(a.title), text: x.text, picture, link: `https://nightlifez.com/events/${a.slug}?utm_content=ad-${a.id}`, city: town(b?.cities[0]?.id ?? x.city), km: b?.cities[0]?.km ?? x.km, ...(b ? { cities: b.cities.map((c) => ({ name: town(c.id), km: c.km })), interests: b.interests.map((i) => INTERESTS.find((y) => y.id === i)?.q).filter(Boolean), headline: b.headline } : {}), ageMin: x.ageMin, ageMax: x.ageMax, gender: x.gender, budget: a.ads_inr, start, end: String(a.e) }).catch((e) => ({ ok: false, error: e instanceof Error ? e.message : String(e), rights: false, campaign: undefined }));
    if (r.ok) { n++; await pool.query("UPDATE organiser_ads SET status = 'RUNNING', note = '', campaign_id = $2 WHERE id = $1", [a.id, r.campaign]); await tellOrganiser(String(a.organization_id), `📣 Your Instagram ad for ${a.title} is made. Instagram checks it now, then it runs until ${String(a.e).slice(8, 10)}/${String(a.e).slice(5, 7)}.`); }
    else { console.error("[ads] start", a.id, r.error); await pool.query("UPDATE organiser_ads SET status = $2, note = $3, campaign_id = COALESCE($4, campaign_id) WHERE id = $1", [a.id, r.rights ? "HELD" : "STARTING", r.rights ? "Our team finishes the set-up" : `Trying again: ${String(r.error ?? "").slice(0, 160)}`, r.campaign ?? null]); }
  }
  return n;
}
/** Ends an ad and gives back what Meta did not spend, with its GST. */
async function finish(id: string, status: "DONE" | "STOPPED" | "REFUSED", note = ""): Promise<void> {
  await tx(async (c) => {
    const a = (await c.query("SELECT a.*, e.title, m.bank_matched_at FROM organiser_ads a JOIN events e ON e.id = a.event_id LEFT JOIN market_orders m ON m.code = a.order_code WHERE a.id = $1 FOR UPDATE OF a", [id])).rows[0];
    if (!a || ["DONE", "STOPPED", "REFUSED"].includes(a.status)) return;
    await c.query("UPDATE organiser_ads SET status = $2, note = $3 WHERE id = $1", [id, status, note]);
    const here = a.pay_by === "SALES" || a.bank_matched_at, back = here ? Math.floor(a.paid_inr - Number(a.spend_inr) * (1 + AD_GST / 100)) : 0;
    if (back > 0) await c.query("INSERT INTO organiser_adjustments (id, organization_id, amount_inr, reason, ref) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (ref) DO NOTHING", [`adj_b${id}`, a.organization_id, back, `Ad money not spent: ${a.title}`, `back:${id}`]);
  });
}
/** Every hour: spend, views and taps from Meta; stops ads of events that ended, sold out or were cancelled. */
export async function readAds(): Promise<number> {
  const pool = await db(), l = (await pool.query(`SELECT a.id, a.campaign_id, a.organization_id, a.ends_at, a.ads_inr, a.status, e.title, e.lifecycle_status, (SELECT COALESCE(SUM(t.total_quota),0)::int FROM ticket_tiers t WHERE t.event_id = e.id AND NOT t.hidden) AS cap, (SELECT COALESCE(SUM(o.qty),0)::int FROM market_orders o WHERE o.event_id = e.id AND o.refund_state = 'NONE' AND NOT o.is_test) AS sold
    FROM organiser_ads a JOIN events e ON e.id = a.event_id WHERE a.campaign_id IS NOT NULL AND a.status = 'RUNNING' LIMIT 40`)).rows;
  if (!l.length) return 0;
  const r = await callBot<Record<string, { status?: string; spend?: number; shown?: number; reach?: number; clicks?: number; why?: string; error?: string }>>("__ads", "adResults", l.map((a) => String(a.campaign_id)));
  for (const a of l) {
    const x = r[String(a.campaign_id)]; if (!x || x.error) continue;
    const bad = x.status === "DISAPPROVED";
    await pool.query("UPDATE organiser_ads SET spend_inr = $2, shown = $3, reach = $4, clicks = $5, checked_at = NOW(), note = $6 WHERE id = $1", [a.id, Math.min(Number(x.spend ?? 0), a.ads_inr), x.shown ?? 0, x.reach ?? 0, x.clicks ?? 0, bad ? `Instagram did not allow this ad${x.why ? `: ${x.why}` : ""}` : x.status === "PENDING_REVIEW" || x.status === "IN_PROCESS" ? "Instagram checks the ad" : ""]);
    const gone = a.lifecycle_status !== "PUBLISHED" || a.sold >= a.cap, over = new Date(a.ends_at).getTime() < Date.now() - 36e5 * 3; // Meta counts the last views a little later
    if (over) { await finish(String(a.id), "DONE"); continue; }
    if (bad || gone) { const s = await callBot<{ ok: boolean }>("__ads", "stopAd", String(a.campaign_id)); if (s.ok) { await finish(String(a.id), "STOPPED", bad ? `Instagram did not allow this ad${x.why ? `: ${x.why}` : ""}. The rest of the money goes back into your next settlement.` : a.sold >= a.cap ? "Sold out, so we stopped the ad." : "The event is not on sale any more."); if (bad) await tellOrganiser(String(a.organization_id), `Instagram did not allow your ad for ${a.title}. The money goes back into your next settlement.`); } }
  }
  return l.length;
}
/** The organiser stops his own ad. */
export async function stopAd(orgId: string | null, id: string, actor: Actor): Promise<void> {
  const a = (await (await db()).query("SELECT * FROM organiser_ads WHERE id = $1 AND ($2::text IS NULL OR organization_id = $2)", [id, orgId])).rows[0];
  if (!a) throw new Error("Ad not found.");
  if (a.status === "WAITING") { await (await db()).query("UPDATE organiser_ads SET status = 'REFUSED', note = 'Not paid' WHERE id = $1 AND status = 'WAITING'", [id]); return; }
  if (["DONE", "STOPPED", "REFUSED"].includes(a.status)) throw new Error("This ad is over already.");
  if (a.pay_by === "UPI" && a.status === "CHECKING") throw new Error("We are checking your payment. Please try again when it is confirmed.");
  if (a.campaign_id) { const s = await callBot<{ ok: boolean; error?: string }>("__ads", "stopAd", String(a.campaign_id)); if (!s.ok) throw new Error("The ad could not be stopped right now. Please try again in a minute."); await readAds().catch(() => 0); }
  await finish(id, orgId ? "STOPPED" : "REFUSED", orgId ? "You stopped this ad." : "Our team did not start this ad. The money goes back into your next settlement.");
  await recordAuditLog({ actorUserId: actor.id, actorEmail: actor.email, actorRole: actor.role, action: "AD_STOPPED", targetType: "organiser_ad", targetId: id });
}
export async function listAds(orgId: string | null): Promise<AdRow[]> {
  return (await (await db()).query(`SELECT a.*, e.title, e.slug, e.artwork_url, g.name AS org, COALESCE(o.n,0)::int AS tickets, COALESCE(o.inr,0)::int AS sales FROM organiser_ads a JOIN events e ON e.id = a.event_id JOIN organizations g ON g.id = a.organization_id
    LEFT JOIN (SELECT src, SUM(qty) AS n, SUM(tickets_inr) AS inr FROM market_orders WHERE refund_state = 'NONE' AND NOT is_test AND src LIKE 'ad-%' GROUP BY 1) o ON o.src = 'ad-' || a.id
    WHERE ($1::text IS NULL OR a.organization_id = $1) ORDER BY a.created_at DESC LIMIT 100`, [orgId])).rows.map((a) => ({ id: String(a.id), event: String(a.title), eventId: String(a.event_id), slug: String(a.slug), paid: a.paid_inr, ads: a.ads_inr, payBy: String(a.pay_by), status: a.status as AdStatus, note: String(a.note), spend: Number(a.spend_inr), shown: a.shown, reach: a.reach, clicks: a.clicks, tickets: a.tickets, sales: a.sales, starts: new Date(a.starts_at).toISOString(), ends: new Date(a.ends_at).toISOString(), text: String(a.setup_json.text), city: String(a.setup_json.city), km: a.setup_json.km, organiser: String(a.org), orderCode: a.order_code, at: new Date(a.created_at).toISOString(), brief: (a.setup_json.brief as AdBrief | undefined) ?? null, photo: a.setup_json.brief?.picture ? `/api/media/${a.setup_json.brief.picture}` : String(a.artwork_url ?? ""), ageMin: a.setup_json.ageMin, ageMax: a.setup_json.ageMax, who: a.setup_json.gender ?? 0, days: a.setup_json.days }));
}
