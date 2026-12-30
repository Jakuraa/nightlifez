import { getAds } from "../admin/ads.ts";
import { getNeon } from "../admin/neon.ts";
import { getCloud, getTech } from "../admin/tech.ts";
import { getInsights, type Insights } from "../insights/service.ts";
import { ring } from "../marketplace/bell.ts";
import { db } from "../marketplace/organisers.ts";
import { type Advice, advise, type Campaign, type DbDeep, judgeAds, type Judged, type Load, type Money, room, type Room, RUPEES, safeTimes, type Tech } from "./advice.ts";
import type { Pnl } from "./brain.ts";
import { getView, HOUSE } from "./engine.ts";

/** Gathers what is measured, asks the rules in advice.ts, and keeps the answer. */
const KEPT = "adv_view", WEB = "nightlifez.com", DAY = 864e5, dayOf = (t: number) => new Date(t + 330 * 6e4).toISOString().slice(0, 10);
const soft = async <T>(what: string, p: Promise<T>, d: T): Promise<T> => { try { return await p; } catch (e) { console.error("[advisor]", what, e instanceof Error ? e.message : e); return d; } };

/** What a look at the database itself says. Only reads, each question on its own, so a missing right never hides the others. */
export async function dbDeep(): Promise<DbDeep> {
  const pool = await db(), q = async <T>(what: string, sql: string): Promise<T[]> => (await soft(what, pool.query(sql).then((r) => r.rows as T[]), []));
  const [a, dead, scans, idx, orders, phones, money, roll, slow] = await Promise.all([
    q<{ w: number; i: number }>("locks", "SELECT COUNT(*) FILTER (WHERE wait_event_type = 'Lock')::int AS w, COUNT(*) FILTER (WHERE state = 'idle in transaction' AND state_change < NOW() - INTERVAL '1 minute')::int AS i FROM pg_stat_activity WHERE datname = current_database()"),
    q<{ table: string; dead: number; live: number }>("dead", "SELECT relname AS table, n_dead_tup::int AS dead, n_live_tup::int AS live FROM pg_stat_user_tables WHERE n_dead_tup > 5000 AND n_dead_tup > n_live_tup * 0.4 ORDER BY n_dead_tup DESC LIMIT 5"),
    q<{ table: string; rows: number; scans: number; index: number }>("scans", "SELECT relname AS table, n_live_tup::int AS rows, seq_scan::int AS scans, COALESCE(idx_scan,0)::int AS index FROM pg_stat_user_tables WHERE n_live_tup > 5000 AND seq_scan > 500 AND seq_scan > COALESCE(idx_scan,0) ORDER BY seq_scan * n_live_tup DESC LIMIT 5"),
    q<{ table: string; tableMb: number; indexMb: number }>("sizes", `SELECT relname AS table, ROUND(pg_relation_size(relid) / 1048576.0, 1)::float AS "tableMb", ROUND(pg_indexes_size(relid) / 1048576.0, 1)::float AS "indexMb" FROM pg_stat_user_tables ORDER BY pg_total_relation_size(relid) DESC LIMIT 6`),
    q<{ n: number }>("order doubles", "SELECT COUNT(*)::int AS n FROM (SELECT code FROM market_orders GROUP BY code HAVING COUNT(*) > 1) x"), q<{ n: number }>("phone doubles", "SELECT COUNT(*)::int AS n FROM (SELECT phone FROM users WHERE phone IS NOT NULL GROUP BY phone HAVING COUNT(*) > 1) x"),
    q<{ n: number }>("sums", "SELECT COUNT(*)::int AS n FROM market_orders WHERE kind = 'TICKET' AND total_inr <> tickets_inr + fee_inr AND organization_id <> 'x' AND fee_inr > 0"), q<{ r: number }>("rollback", "SELECT ROUND(100.0 * xact_rollback / NULLIF(xact_commit + xact_rollback, 0), 2)::float AS r FROM pg_stat_database WHERE datname = current_database()"),
    pool.query("SELECT 1 FROM pg_extension WHERE extname = 'pg_stat_statements'").then(async (r) => (r.rowCount ? (await pool.query("SELECT LEFT(regexp_replace(query, '\\s+', ' ', 'g'), 120) AS query, ROUND(mean_exec_time)::int AS ms, calls::int AS calls FROM pg_stat_statements WHERE calls > 20 AND mean_exec_time > 100 ORDER BY mean_exec_time DESC LIMIT 5")).rows as DbDeep["slow"] : null)).catch(() => null)
  ]);
  return { waiting: a[0]?.w ?? 0, idleTx: a[0]?.i ?? 0, dead, scans, doubles: [{ what: "Order numbers used twice", n: orders[0]?.n ?? 0 }, { what: "Phone numbers with two accounts", n: phones[0]?.n ?? 0 }], broken: [{ what: "Orders where ticket and fee do not make the total", n: money[0]?.n ?? 0 }], rolledBack: roll[0]?.r ?? null, slow, indexes: idx };
}
interface Seen { mb: number; runs: number; errors: number; cpu: number }
async function history(): Promise<Tech["history"]> { return (await (await db()).query("SELECT to_char(day,'YYYY-MM-DD') AS day, data FROM bi_days WHERE org = 'tech' AND day > CURRENT_DATE - 31 ORDER BY day")).rows.map((r) => ({ day: String(r.day), mb: Number((r.data as Seen).mb), runs: Number((r.data as Seen).runs), errors: Number((r.data as Seen).errors) })); }
export interface TechNow { tech: Tech; load: Load | null; rooms: Room[]; safe: number | null; bill: { usd: number | null; end: string | null }; line: { day: string; n: number; err: number; cpu: number }[] }
export async function techNow(now = Date.now()): Promise<TechNow> {
  const [t, deep, cloud] = await Promise.all([getTech(7), dbDeep(), soft("cloud", getCloud(), { connected: false })]), today = dayOf(now), full = t.line.filter((x) => x.day < today && x.n > 0), sum = (l: typeof t.line, k: "n" | "err" | "cpu") => l.reduce((a, x) => a + x[k], 0);
  if (t.db.ok) await soft("day", (await db()).query("INSERT INTO bi_days (day, org, data) VALUES ($1::date,'tech',$2) ON CONFLICT (day, org) DO UPDATE SET data = $2", [today, JSON.stringify({ mb: t.db.mb, runs: sum(t.line.slice(-1), "n"), errors: sum(t.line.slice(-1), "err"), cpu: sum(t.line.slice(-1), "cpu") } satisfies Seen)]), null);
  const slow = [...t.programs].filter((p) => p.n >= 20).sort((a, b) => b.avg - a.avg)[0], load = full.length ? { runs: Math.round(sum(full, "n") / full.length), cpuMs: Math.round(sum(full, "cpu") / full.length), days: full.length, peakHour: t.peakHour } : null, cost = "data" in cloud ? cloud.data?.cost : undefined;
  return { tech: { days: 7, runs: sum(t.line, "n"), errors: sum(t.line, "err"), cpuMs: sum(t.line, "cpu"), peakHour: t.peakHour, slowest: slow ? { name: slow.name, ms: slow.avg, n: slow.n } : null, db: { ok: t.db.ok, ms: t.db.ms, mb: t.db.mb, open: t.db.open, max: t.db.max, hit: t.db.hit }, deep: t.db.ok ? deep : null, history: await soft("history", history(), []), watching: t.watching, neon: await soft("neon", getNeon().then((n) => n.say.filter((s) => s.bad).map((s) => s.text)), []) }, load, rooms: load ? room(load) : [], safe: load ? safeTimes(load) : null, bill: { usd: cost?.price ?? null, end: cost?.periodEnd ?? null }, line: t.line };
}

/** Of every ₹100 of income: what the servers take. The dollar price is an assumption and is shown as one. */
export interface Share { revenue: number; server: number | null; per100: number | null; rate: number }
export interface Review { from: string; to: string; good: string[]; bad: string[]; next: string[]; numbers: { name: string; now: number; before: number; money?: boolean }[] }
export interface AdvisorView { at: string; advice: Advice[]; ads: Judged[] | null; adsNote: string; tech: TechNow | null; share: Share | null; review: Review; checked: { name: string; say: string; /** null: nobody can tell from here */ ok: boolean | null }[] }

export function review(d: Insights, advice: Advice[], today: string): Review {
  const b = d.before, s = d.steps, n = (name: string, a: number, z: number, money = false) => ({ name, now: a, before: z, ...(money ? { money } : {}) }), numbers = [n("Visitors", s.visitors, b?.steps.visitors ?? 0), n("Opened an event", s.event, b?.steps.event ?? 0), n("Tapped Book", s.form, b?.steps.form ?? 0), n("Reached WhatsApp", s.chat, b?.steps.chat ?? 0), n("Paid", s.paid, b?.steps.paid ?? 0), n("Sales", s.sales, b?.steps.sales ?? 0, true)];
  const word = (x: (typeof numbers)[number]) => `${x.name}: ${x.money ? "₹" : ""}${x.now.toLocaleString("en-IN")}, before ${x.money ? "₹" : ""}${x.before.toLocaleString("en-IN")}`, big = numbers.filter((x) => x.before >= 10), from = new Date(Date.parse(today) - 6 * DAY).toISOString().slice(0, 10);
  return { from, to: today, numbers, good: big.filter((x) => x.now >= x.before * 1.1).map(word), bad: big.filter((x) => x.now <= x.before * 0.9).map(word), next: advice.slice(0, 3).map((a) => a.todo) };
}
export async function ownerAds(): Promise<{ list: Campaign[] | null; note: string }> {
  const [a, mine] = await Promise.all([getAds("month", WEB), (await db()).query("SELECT id FROM bi_moves WHERE act_json->>'do' = 'ad'")]); if (!a.connected) return { list: null, note: "Meta is not connected, so ads cannot be judged." };
  const ids = new Set(mine.rows.map((r) => String(r.id))), their = (c: string) => /^ORG \|/.test(c) && !ids.has(c.split("|").pop()!.trim());
  return { note: a.error || "Last 30 days. Paid bookings are matched by the ad's own number. A sale that started in a WhatsApp chat can be missing.", list: [...a.ads.map((x) => ({ id: x.id, name: x.name, status: x.status, spend: x.spend, visitors: x.visitors, booked: x.booked, paid: x.paid, sales: x.sales, quick: x.quick, theirs: their(x.campaign) })), ...a.pay.map((x) => ({ id: x.id, name: x.name, status: x.status, spend: x.spend, visitors: x.chats, booked: x.opened, paid: x.paid, sales: x.sales, quick: null, theirs: false }))] };
}
export async function buildAdvisor(now = Date.now()): Promise<AdvisorView> {
  const today = dayOf(now), [week, ads, tech, view] = await Promise.all([getInsights("week", WEB, now), soft("ads", ownerAds(), { list: null, note: "The ads could not be read just now." } as { list: Campaign[] | null; note: string }), soft("tech", techNow(now), null), soft("money", getView(HOUSE), null)]);
  const m: Pnl | undefined = view?.ranges.find((r) => r.name === "28 days")?.money, o: Pnl | undefined = view?.ranges.find((r) => r.name === "28 days before")?.money, keep = view?.plan.keep ?? null, checking = (await soft("checking", (await db()).query("SELECT COUNT(*)::int AS n FROM market_orders WHERE bank_matched_at IS NULL AND refund_state = 'NONE' AND NOT is_test AND total_inr > 0"), null))?.rows[0]?.n ?? 0;
  const money: Money | null = m ? { revenue: m.revenue, before: o?.revenue ?? 0, spent: m.spent + (m.partners ?? 0), ads: m.ads, margin: m.margin, marginBefore: o?.margin ?? null, perTicket: m.passes ? m.revenue / m.passes : null, perTicketBefore: o?.passes ? o.revenue / o.passes : null, keep, checking, serverUsd: tech?.bill.usd ?? null, orders: m.orders } : null;
  const advice = advise({ side: "owner", now: week, ads: ads.list, adsPeriod: "30 days", money, tech: tech?.tech ?? null }), server = tech?.bill.usd == null ? null : Math.round(tech.bill.usd * RUPEES), t = tech?.tech;
  const checked = [{ name: "Website", ok: Boolean(t?.watching) && t!.errors <= t!.runs * 0.01, say: t?.watching ? `${t.errors.toLocaleString("en-IN")} errors in ${t.runs.toLocaleString("en-IN")} runs, 7 days` : "The watcher gives no numbers" }, { name: "Database", ok: Boolean(t?.db.ok), say: t?.db.ok ? `${t.db.ms} ms, ${t.db.mb} MB, ${t.db.open} of ${t.db.max} connections` : "No answer" }, { name: "Records", ok: Boolean(t?.deep) && ![...t!.deep!.broken, ...t!.deep!.doubles].some((x) => x.n), say: t?.deep ? "Orders, sums and accounts checked" : "Not checked" }, { name: "Database backup", ok: null, say: "Kept by Neon. We cannot read its state from here, look in Neon once a month" }, { name: "Ads", ok: Boolean(ads.list), say: ads.list ? `${ads.list.length} read` : ads.note }];
  return { at: new Date(now).toISOString(), advice, ads: ads.list ? judgeAds(ads.list.filter((a) => !a.theirs), keep) : null, adsNote: ads.note, tech, share: m ? { revenue: m.revenue, server, per100: server !== null && m.revenue ? Math.round((server / m.revenue) * 1000) / 10 : null, rate: RUPEES } : null, review: review(week, advice, today), checked };
}
/** The page. Built again when the kept one is older than 15 minutes. */
export async function getAdvisor(fresh = false, now = Date.now()): Promise<AdvisorView> {
  const pool = await db(), v = (await pool.query("SELECT value FROM market_settings WHERE key = $1", [KEPT])).rows[0]?.value as string | undefined; if (v) { try { const k = JSON.parse(v) as AdvisorView; if (now - Date.parse(k.at) < (fresh ? 1 : 15) * 6e4) return k; } catch { /* build it again */ } }
  const n = await buildAdvisor(now); await pool.query("INSERT INTO market_settings (key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value = $2", [KEPT, JSON.stringify(n)]); return n;
}
/** After each round: one bell for what is wrong now (never the same thing twice in 3 days), and the review of the week on Monday. */
export async function advisorSweep(now = Date.now()): Promise<{ alerts: number; review: boolean }> {
  const v = await getAdvisor(true, now), pool = await db(), today = dayOf(now), bad = v.advice.filter((a) => a.alert && a.level === 1), news: Advice[] = [];
  for (const a of bad) if (!(await pool.query("SELECT 1 FROM notices WHERE org = $1 AND ref LIKE $2 AND at > NOW() - INTERVAL '3 days'", [HOUSE, `adv:%|${a.id.replace(/[%_\\]/g, "")}|%`])).rowCount) news.push(a);
  if (news.length) await ring(HOUSE, "plan", news[0]!.title, `${news[0]!.seen} ${news[0]!.todo}${news.length > 1 ? ` And ${news.length - 1} more.` : ""}`, "/admin#intel/advisor", `adv:${now}|${news.map((a) => a.id.replace(/[%_\\]/g, "")).join("|")}|`);
  let done = false; if (new Date(`${today}T00:00:00Z`).getUTCDay() === 1 && (await pool.query("INSERT INTO bi_days (day, org, data) VALUES ($1::date,'review',$2) ON CONFLICT (day, org) DO NOTHING", [today, JSON.stringify(v.review)])).rowCount) { done = true; await ring(HOUSE, "plan", "Your week is ready", [...v.review.good.slice(0, 1), ...v.review.bad.slice(0, 1), v.review.next[0] ?? ""].filter(Boolean).join(". "), "/admin#god/week", `week:${today}`); }
  return { alerts: news.length, review: done };
}
export async function pastReviews(): Promise<Review[]> { return (await (await db()).query("SELECT data FROM bi_days WHERE org = 'review' ORDER BY day DESC LIMIT 26")).rows.map((r) => r.data as Review); }

// ---------- the same advisor for one organiser: only his own events, buyers and ads ----------
export interface OrgAdvisor { at: string; advice: Advice[]; ads: Judged[]; review: Review }
export async function orgAdvisor(org: string, host: string | null, links: Record<string, string>, now = Date.now()): Promise<OrgAdvisor> {
  const [{ listOrganiserEvents }, { listAds }] = await Promise.all([import("../marketplace/events.ts"), import("../marketplace/adrun.ts")]), [events, ads, view] = await Promise.all([listOrganiserEvents(org), soft("org ads", listAds(org), []), soft("org money", getView(org), null)]);
  const week = await getInsights("week", host, now, { oid: org, slugs: new Set(events.map((e) => e.slug)), links }), list: Campaign[] = ads.map((a) => ({ id: a.id, name: a.event, status: a.status, spend: a.spend * 1.18, visitors: a.clicks, booked: 0, paid: a.tickets, sales: a.sales, quick: null }));
  const m = view?.ranges.find((r) => r.name === "28 days")?.money, o = view?.ranges.find((r) => r.name === "28 days before")?.money, money: Money | null = m ? { revenue: m.revenue, before: o?.revenue ?? 0, spent: m.spent, ads: m.ads, margin: m.margin, marginBefore: o?.margin ?? null, perTicket: m.passes ? m.revenue / m.passes : null, perTicketBefore: o?.passes ? o.revenue / o.passes : null, keep: 100, checking: 0, serverUsd: null, orders: m.orders } : null;
  const advice = advise({ side: "organiser", now: week, ads: list, adsPeriod: "Since each ad started", money, tech: null }); return { at: new Date(now).toISOString(), advice, ads: judgeAds(list, 100), review: review(week, advice, dayOf(now)) };
}
