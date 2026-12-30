import crypto from "node:crypto";
import { recordAuditLog } from "../authStore.ts";
import { db, type Actor } from "../marketplace/organisers.ts";
import { openJson, sealJson } from "../marketplace/seal.ts";

/**
 * Google Analytics 4 and Google Search Console inside the admin page. Google only lets us look, with a service account that the owner makes.
 * Its key is stored sealed and never shown again. Without a key the page says what to do, and everything else works on.
 */
export const GA = { property: "571921802", stream: "G-T0NNJN6B8G", tag: "GTM-NGC7TK4K" }, SITE = "nightlifez.com", CLIENT = /(?:^|;\s*)_ga=GA1\.\d\.(\d{4,12}\.\d{8,12})(?:;|$)/, SESSION = /(?:^|;\s*)_ga_T0NNJN6B8G=GS\d\.\d\.s?(\d{8,12})/;
/** Remembers which browser made an order, by Google's own random number, so a payment in WhatsApp later belongs to the right visit. A fault here never stops a booking. */
export async function noteOrder(code: string, cookie: string | null): Promise<void> {
  const c = CLIENT.exec(cookie ?? "")?.[1]; if (!c) return; try { await (await db()).query("INSERT INTO ga_orders (code, client, session) VALUES ($1,$2,$3) ON CONFLICT (code) DO NOTHING", [code, c, SESSION.exec(cookie ?? "")?.[1] ?? ""]); } catch (e) { console.warn("[google order]", e instanceof Error ? e.message : e); }
}
const KEY = "google_key", SECRET = "google_mp", KEPT = "google_view", SENT = "google_sent";
type Fetcher = (u: string, i?: RequestInit) => Promise<Response>; let web: Fetcher = (u, i) => fetch(u, i); export function setGoogleFetchForTests(f: Fetcher | null): void { web = f ?? ((u, i) => fetch(u, i)); }
interface Account { client_email: string; private_key: string }
export interface GRow { name: string; users: number; sessions: number; engaged: number; keys: number }
export interface GoogleView {
  connected: boolean; sales: boolean; mail?: string; at?: string; error?: string; searchError?: string;
  ga?: { days: number; users: number; fresh: number; sessions: number; engaged: number; seconds: number; before: { users: number; sessions: number } | null; channels: GRow[]; pages: GRow[]; cities: GRow[]; events: { name: string; count: number; users: number }[]; line: { day: string; users: number }[] };
  search?: { clicks: number; shown: number; place: number | null; words: { name: string; clicks: number; shown: number; place: number }[]; pages: { name: string; clicks: number; shown: number; place: number }[] };
}
const read = async (k: string[]) => new Map((await (await db()).query("SELECT key, value FROM market_settings WHERE key = ANY($1::text[])", [k])).rows.map((r) => [String(r.key), String(r.value)]));
const write = async (k: string, v: string) => { await (await db()).query("INSERT INTO market_settings (key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value = $2", [k, v]); };
const b64 = (x: string) => Buffer.from(x).toString("base64url");
async function token(a: Account, scope: string): Promise<string> {
  const now = Math.floor(Date.now() / 1000), head = `${b64(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${b64(JSON.stringify({ iss: a.client_email, scope, aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 900 }))}`;
  const r = await web("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${head}.${crypto.createSign("RSA-SHA256").update(head).sign(a.private_key, "base64url")}` }).toString(), signal: AbortSignal.timeout(15_000) }), j = (await r.json().catch(() => ({}))) as { access_token?: string; error_description?: string };
  if (!j.access_token) throw new Error(`Google refused the key: ${(j.error_description ?? String(r.status)).slice(0, 120)}`); return j.access_token;
}
async function call<T>(t: string, url: string, body?: unknown): Promise<T> {
  const r = await web(url, { method: body ? "POST" : "GET", headers: { Authorization: `Bearer ${t}`, "Content-Type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(20_000) }), j = (await r.json().catch(() => ({}))) as T & { error?: { message?: string } };
  if (!r.ok) throw new Error((j.error?.message ?? `Google answered ${r.status}`).replace(/https?:\S+/g, "").slice(0, 180)); return j;
}
interface Report { rows?: { dimensionValues?: { value: string }[]; metricValues?: { value: string }[] }[] }
const cell = (r: NonNullable<Report["rows"]>[number] | undefined, i: number) => Number(r?.metricValues?.[i]?.value ?? 0), dim = (r: NonNullable<Report["rows"]>[number], i = 0) => r.dimensionValues?.[i]?.value ?? "";
async function readGa(a: Account): Promise<NonNullable<GoogleView["ga"]>> {
  const t = await token(a, "https://www.googleapis.com/auth/analytics.readonly"), now = [{ startDate: "27daysAgo", endDate: "today" }], M = ["activeUsers", "sessions", "engagedSessions", "keyEvents"].map((name) => ({ name }));
  const by = (d: string) => ({ dateRanges: now, dimensions: [{ name: d }], metrics: M, limit: 12, orderBys: [{ metric: { metricName: "activeUsers" }, desc: true }] });
  const url = `https://analyticsdata.googleapis.com/v1beta/properties/${GA.property}:batchRunReports`, [x, y] = await Promise.all([
    call<{ reports: Report[] }>(t, url, { requests: [{ dateRanges: [...now, { startDate: "55daysAgo", endDate: "28daysAgo" }], metrics: ["activeUsers", "newUsers", "sessions", "engagedSessions", "userEngagementDuration"].map((name) => ({ name })) }, by("sessionDefaultChannelGroup"), by("pagePath"), by("city")] }),
    call<{ reports: Report[] }>(t, url, { requests: [{ dateRanges: now, dimensions: [{ name: "eventName" }], metrics: [{ name: "eventCount" }, { name: "totalUsers" }], limit: 25, orderBys: [{ metric: { metricName: "eventCount" }, desc: true }] }, { dateRanges: now, dimensions: [{ name: "date" }], metrics: [{ name: "activeUsers" }], orderBys: [{ dimension: { dimensionName: "date" } }] }] })]);
  const all = x.reports[0]?.rows ?? [], one = all.find((r) => dim(r) !== "date_range_1"), old = all.find((r) => dim(r) === "date_range_1"), rows = (r?: Report): GRow[] => (r?.rows ?? []).map((q) => ({ name: dim(q), users: cell(q, 0), sessions: cell(q, 1), engaged: cell(q, 2), keys: cell(q, 3) }));
  return { days: 28, users: cell(one, 0), fresh: cell(one, 1), sessions: cell(one, 2), engaged: cell(one, 3), seconds: cell(one, 0) ? Math.round(cell(one, 4) / cell(one, 0)) : 0, before: old ? { users: cell(old, 0), sessions: cell(old, 2) } : null, channels: rows(x.reports[1]), pages: rows(x.reports[2]), cities: rows(x.reports[3]), events: (y.reports[0]?.rows ?? []).map((q) => ({ name: dim(q), count: cell(q, 0), users: cell(q, 1) })), line: (y.reports[1]?.rows ?? []).map((q) => ({ day: dim(q).replace(/(\d{4})(\d\d)(\d\d)/, "$1-$2-$3"), users: cell(q, 0) })) };
}
interface Found { rows?: { keys?: string[]; clicks: number; impressions: number; position: number }[] }
async function readSearch(a: Account): Promise<NonNullable<GoogleView["search"]>> {
  const t = await token(a, "https://www.googleapis.com/auth/webmasters.readonly"), sites = (await call<{ siteEntry?: { siteUrl: string }[] }>(t, "https://www.googleapis.com/webmasters/v3/sites")).siteEntry ?? [], site = sites.find((s) => s.siteUrl === `sc-domain:${SITE}`) ?? sites.find((s) => s.siteUrl.includes(`//${SITE}`)); if (!site) throw new Error("Add this service account as a user in Search Console first.");
  const day = (n: number) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10), ask = (dimensions: string[]) => call<Found>(t, `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(site.siteUrl)}/searchAnalytics/query`, { startDate: day(30), endDate: day(2), dimensions, rowLimit: 25 }), [all, words, pages] = await Promise.all([ask([]), ask(["query"]), ask(["page"])]);
  const rows = (f: Found) => (f.rows ?? []).map((r) => ({ name: (r.keys?.[0] ?? "").replace(`https://${SITE}`, "") || "/", clicks: r.clicks, shown: r.impressions, place: Math.round(r.position * 10) / 10 })), s = all.rows?.[0]; return { clicks: s?.clicks ?? 0, shown: s?.impressions ?? 0, place: s ? Math.round(s.position * 10) / 10 : null, words: rows(words), pages: rows(pages) };
}
/** Asks Google at most every 30 minutes. */
export async function getGoogle(fresh = false): Promise<GoogleView> {
  const s = await read([KEY, SECRET, KEPT]), key = s.get(KEY), sales = s.has(SECRET); if (!key) return { connected: false, sales };
  const old = s.get(KEPT) ? (JSON.parse(s.get(KEPT)!) as GoogleView) : null; if (old?.at && Date.now() - Date.parse(old.at) < (fresh ? 1 : 30) * 6e4) return { ...old, sales };
  const at = new Date().toISOString(); let out: GoogleView; try { const a = openJson<Account>(key, KEY), [ga, se] = await Promise.allSettled([readGa(a), readSearch(a)]), say = (x: PromiseSettledResult<unknown>) => (x.status === "rejected" ? (x.reason instanceof Error ? x.reason.message : "Google could not be read.") : undefined); out = { connected: true, sales, mail: a.client_email, at, ga: ga.status === "fulfilled" ? ga.value : old?.ga, search: se.status === "fulfilled" ? se.value : old?.search, error: say(ga), searchError: say(se) }; } catch (e) { console.error("[google]", e instanceof Error ? e.message : e); out = { ...(old ?? { connected: true }), connected: true, sales, at, error: "The stored key could not be opened. Please paste it again." }; }
  await write(KEPT, JSON.stringify(out)); return out;
}
/** The key file of the service account, or the secret that lets us send paid bookings to Google Analytics. Empty takes it away. */
export async function saveGoogle(raw: unknown, what: "key" | "sales", actor: Actor): Promise<void> {
  const v = String(raw ?? "").trim(), pool = await db(), log = (action: string) => recordAuditLog({ actorUserId: actor.id, actorEmail: actor.email, actorRole: actor.role, action, targetType: "server", targetId: "google" }), slot = what === "key" ? KEY : SECRET;
  if (!v) { await pool.query("DELETE FROM market_settings WHERE key = ANY($1::text[])", [what === "key" ? [KEY, KEPT] : [SECRET]]); return void (await log(what === "key" ? "GOOGLE_KEY_REMOVED" : "GOOGLE_SALES_REMOVED")); }
  if (what === "sales") { if (!/^[\w-]{16,60}$/.test(v)) throw new Error("This does not look like an API secret. Please copy it again."); await write(slot, sealJson(v, slot)); return void (await log("GOOGLE_SALES_ADDED")); }
  let a: Account; try { const j = JSON.parse(v) as Partial<Account>; if (!/^[\w.-]+@[\w.-]+\.iam\.gserviceaccount\.com$/.test(j.client_email ?? "") || !/^-----BEGIN PRIVATE KEY-----/.test(j.private_key ?? "")) throw new Error(); a = { client_email: j.client_email!, private_key: j.private_key! }; } catch { throw new Error("Please paste the whole key file. It starts with { and has client_email in it."); }
  await token(a, "https://www.googleapis.com/auth/analytics.readonly"); await write(slot, sealJson(a, slot)); await pool.query("DELETE FROM market_settings WHERE key = $1", [KEPT]); await log("GOOGLE_KEY_ADDED");
}
/** Tells Google Analytics about paid bookings: code, event, amount and Google's own random number of the browser. Never a name or a phone number. */
export async function tellSales(now = Date.now()): Promise<number> {
  const s = await read([SECRET, SENT]), sealed = s.get(SECRET); if (!sealed) return 0; const from = s.get(SENT) ?? new Date(now - 864e5).toISOString(), pool = await db();
  const rows = (await pool.query("SELECT o.code, o.qty, o.total_inr, o.paid_at, COALESCE(e.slug,'') AS slug, COALESCE(e.title,'') AS title, q.client, q.session FROM market_orders o LEFT JOIN events e ON e.id = o.event_id LEFT JOIN ga_orders q ON q.code = o.code WHERE o.kind = 'TICKET' AND NOT o.is_test AND o.refund_state = 'NONE' AND o.paid_at > $1 AND o.paid_at > NOW() - INTERVAL '70 hours' ORDER BY o.paid_at LIMIT 100", [from])).rows; if (!rows.length) return 0;
  const secret = openJson<string>(sealed, SECRET); let n = 0, last = from;
  for (const o of rows) { const value = Number(o.total_inr), r = await web(`https://www.google-analytics.com/mp/collect?measurement_id=${GA.stream}&api_secret=${encodeURIComponent(secret)}`, { method: "POST", body: JSON.stringify({ client_id: o.client ?? `order.${crypto.createHash("sha256").update(String(o.code)).digest("hex").slice(0, 16)}`, timestamp_micros: new Date(o.paid_at).getTime() * 1000, events: [{ name: "purchase", params: { transaction_id: String(o.code), currency: "INR", value, engagement_time_msec: 1, ...(o.session ? { session_id: String(o.session) } : {}), items: [{ item_id: o.slug, item_name: o.title, quantity: Number(o.qty), price: Math.round(value / Math.max(1, Number(o.qty))) }] } }] }), signal: AbortSignal.timeout(10_000) }).catch(() => null); if (!r?.ok) break; n++; last = new Date(o.paid_at).toISOString(); }
  if (n) await write(SENT, last); await pool.query("DELETE FROM ga_orders WHERE at < NOW() - INTERVAL '7 days'"); return n;
}
