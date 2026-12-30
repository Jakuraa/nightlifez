import crypto from "node:crypto";
import { getAds } from "../admin/ads.ts";
import { paidOn, type Cost } from "../admin/results.ts";
import { recordAuditLog } from "../authStore.ts";
import { getInsights } from "../insights/service.ts";
import { getSales } from "../insights/sales.ts";
import { getAccounts, getOwnerAccounts } from "../marketplace/accounts.ts";
import { listAds, orderAd, RISKY, stopAd } from "../marketplace/adrun.ts";
import { AD_GST, adsFor, interestsFor, INTERESTS } from "../marketplace/adtext.ts";
import { callBot, getShopBridge, type ShopItem } from "../marketplace/bridge.ts";
import { HOUSE_ORG_ID } from "../marketplace/config.ts";
import { listLeads } from "../marketplace/leads.ts";
import { customerSummary } from "../marketplace/links.ts";
import { ring } from "../marketplace/bell.ts";
import { listOrganiserEvents, saveCode } from "../marketplace/events.ts";
import { askForMoney, organiserBalance, tellOrganiser } from "../marketplace/orders.ts";
import { saveReach } from "../marketplace/reach.ts";
import { evScore } from "../marketplace/score.ts";
import { db, type Actor } from "../marketplace/organisers.ts";
import { pushTo } from "../marketplace/push.ts";
import { countOpen } from "../marketplace/reports.ts";
import { type Act, adsOf, type After, decide, decideOrg, type Draft, goalView, type GoalView, judge, milestones, mind, type Move, ORG_PLAN, type OrgFacts, type OwnerFacts, OWNER_PLAN, type Plan, pnl, type Pnl, type Power, soon, speed, type Speed, type Step, type Verdict, type Window } from "./brain.ts";
import type { Due } from "./dates.ts";
import { gaps, type Gap, type Listing, marketOf, type MarketDay, RIVALS, type Rival } from "./market.ts";

/** Reads the facts, lets the brain decide, does what it may do by itself, and later checks if that was right. */
export const HOUSE = HOUSE_ORG_ID, FRONT = "bi_front";
const DAY = 864e5, HOST = "nightlifez.com", ist = (t: number) => new Date(t + 330 * 6e4).toISOString(), dayOf = (t: number) => ist(t).slice(0, 10), back = (d: string, n: number) => new Date(Date.parse(d) - n * DAY).toISOString().slice(0, 10), rs = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;
const ROBOT: Actor = { id: "autopilot", email: null, role: "autopilot" };
const soft = async <T>(what: string, p: Promise<T>, d: T): Promise<T> => { try { return await p; } catch (e) { console.error("[intel]", what, e instanceof Error ? e.message : e); return d; } };
async function read<T>(key: string): Promise<T | null> { const v = (await (await db()).query("SELECT value FROM market_settings WHERE key = $1", [key])).rows[0]?.value; try { return v ? (JSON.parse(v) as T) : null; } catch { return null; } }
async function write(key: string, v: unknown): Promise<void> { await (await db()).query("INSERT INTO market_settings (key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value = $2", [key, JSON.stringify(v)]); }

// ---------- the settings of the autopilot ----------
export async function getPlan(org: string): Promise<Plan> { const base = org === HOUSE ? OWNER_PLAN : ORG_PLAN, p = await read<Partial<Plan>>(`bi_plan:${org}`); return { ...base, ...p, can: { ...base.can, ...p?.can } }; }
export async function savePlan(org: string, raw: Record<string, unknown>, actor: Actor): Promise<Plan> {
  const old = await getPlan(org), int = (v: unknown, lo: number, hi: number, say: string) => { const n = Number(v); if (!Number.isInteger(n) || n < lo || n > hi) throw new Error(say); return n; }, can = (raw.can ?? {}) as Record<string, unknown>, goal = raw.goal as { amount?: unknown; by?: unknown } | null | undefined, today = dayOf(Date.now());
  const p: Plan = { auto: raw.auto === undefined ? old.auto : raw.auto === true, can: Object.fromEntries(Object.entries(old.can).map(([k, v]) => [k, k in can ? can[k] === true : v])) as Record<Power, boolean>, cap: raw.cap === undefined ? old.cap : int(raw.cap === "" ? 0 : raw.cap, 0, 1_000_000, "Please type the ad limit in whole rupees, at most ₹10,00,000."), keep: org !== HOUSE ? 100 : raw.keep === undefined ? old.keep : raw.keep === "" || raw.keep === null ? null : int(raw.keep, 0, 100, "Please type what you keep as a number from 0 to 100."),
    gst: raw.gst === undefined ? old.gst : (["none", "month", "quarter"] as const).find((g) => g === raw.gst) ?? "", tds: raw.tds === undefined ? old.tds : raw.tds === true, company: raw.company === undefined ? old.company : raw.company === true, goal: old.goal };
  if (goal === null) p.goal = null; else if (goal) { const by = String(goal.by ?? ""); if (!/^20\d\d-\d\d-\d\d$/.test(by) || Number.isNaN(Date.parse(by)) || by <= today || by > back(today, -1830)) throw new Error("Please choose a day in the next 5 years for your goal."); const amount = int(goal.amount, 1000, 10_000_000_000, "Please type your goal in whole rupees, from ₹1,000."); p.goal = { amount, by, since: old.goal && old.goal.amount === amount && old.goal.by === by ? old.goal.since : today }; }
  await write(`bi_plan:${org}`, p); await recordAuditLog({ actorUserId: actor.id, actorEmail: actor.email, actorRole: actor.role, action: "AUTOPILOT_CHANGED", targetType: "organization", targetId: org, beforeJson: old, afterJson: p } as Parameters<typeof recordAuditLog>[0]);
  return p;
}

// ---------- the log ----------
const toMove = (r: Record<string, unknown>): Move => ({ id: String(r.id), key: String(r.key), kind: String(r.kind), state: r.state as Move["state"], auto: Boolean(r.auto), level: Number(r.level) as 1 | 2 | 3, title: String(r.title), why: String(r.why), act: (r.act_json as Act | null) ?? null, tab: String(r.tab), cost: Number(r.cost_inr), expect: r.expect_inr === null ? null : Number(r.expect_inr), base: (r.base_json ?? {}) as Record<string, number>, at: new Date(r.at as string).getTime(), check: r.check_at ? new Date(r.check_at as string).getTime() : null, result: String(r.result), verdict: String(r.verdict) as Verdict, lesson: String(r.lesson), gain: r.gain_inr === null ? null : Number(r.gain_inr), ref: String(r.ref), due: r.due_at ? new Date(r.due_at as string).getTime() : null });
export async function moves(org: string): Promise<Move[]> { return (await (await db()).query("SELECT * FROM bi_moves WHERE org = $1 AND (state = 'WAITS' OR at > NOW() - INTERVAL '400 days') ORDER BY at DESC LIMIT 1500", [org])).rows.map(toMove); }

// ---------- facts for the owner ----------
interface RawAds { connected: boolean; error?: string; stale?: string; ads?: { id: string; name: string; campaign: string; spend: number; chats?: number }[] }
/** Ads of organisers run in our Meta account too, but they pay for them. Ads the autopilot started carry its own number and are ours. */
const theirs = (campaign: string, mine: Set<string>) => /^ORG \|/.test(campaign) && !mine.has(campaign.split("|").pop()!.trim());
interface Sold { day: string; org: string; qty: number; own: number; fee: number; tickets: number; src: string; slug: string }
async function sold(since: string): Promise<Sold[]> { return (await (await db()).query("SELECT to_char(o.paid_at AT TIME ZONE 'Asia/Kolkata','YYYY-MM-DD') AS day, o.organization_id AS org, o.qty, CASE WHEN o.organization_id = $1 THEN o.total_inr ELSE 0 END AS own, o.fee_inr AS fee, CASE WHEN o.organization_id = $1 THEN 0 ELSE o.tickets_inr END AS tickets, COALESCE(o.src,'') AS src, COALESCE(e.slug,'') AS slug FROM market_orders o LEFT JOIN events e ON e.id = o.event_id WHERE o.kind = 'TICKET' AND NOT o.is_test AND o.refund_state = 'NONE' AND o.paid_at >= ($2::date::timestamp AT TIME ZONE 'Asia/Kolkata') ORDER BY o.paid_at", [HOUSE, since])).rows as Sold[]; }

export interface Range { name: string; from: string; to: string; money: Pnl }
interface Gathered { facts: OwnerFacts; ranges: Range[]; steps: Step[]; market: MarketDay; list: Listing[]; adsError: string; months: { month: string; own: number; fees: number }[]; perOrder: number; adsConnected: boolean; costKinds: { name: string; amount: number }[] }
async function gather(plan: Plan, past: Move[], now: number): Promise<Gathered> {
  const today = dayOf(now), pool = await db(), mine = new Set(past.filter((m) => m.act?.do === "ad").map((m) => m.id)), four = [back(today, 27), today] as const, prev = [back(today, 55), back(today, 28)] as const, month = [`${today.slice(0, 8)}01`, today] as const, weekW = [back(today, 6), today] as const;
  const raw = (a: string, b: string) => soft<RawAds>("ads", callBot<RawAds>("__ads", "ads", a, b), { connected: false });
  const [rows, costs, a4, aP, aM, aW, ins, ads, items, evs, orgEvs, leadList, idle, reports, wait, acc, ready] = await Promise.all([
    sold(back(today, 1200)), soft<Cost[]>("costs", callBot<Cost[]>("__share", "costs"), []), raw(...four), raw(...prev), raw(...month), raw(...weekW), getInsights("month", HOST, now), soft("ad list", getAds("month", HOST, now), null), soft<ShopItem[]>("list", getShopBridge()?.list() ?? Promise.resolve([]), []),
    pool.query("SELECT e.id, e.slug, e.title, e.category, e.city_slug, e.organization_id, e.artwork_url, to_char(e.starts_at AT TIME ZONE 'Asia/Kolkata','YYYY-MM-DD') AS day, (SELECT MIN(t.price_inr) FROM ticket_tiers t WHERE t.event_id = e.id AND NOT t.hidden)::int AS price, (SELECT COALESCE(SUM(t.total_quota),0) FROM ticket_tiers t WHERE t.event_id = e.id AND NOT t.hidden)::int AS cap, (SELECT COALESCE(SUM(o.qty),0) FROM market_orders o WHERE o.event_id = e.id AND o.refund_state = 'NONE' AND NOT o.is_test)::int AS sold FROM events e JOIN organizations g ON g.id = e.organization_id WHERE e.lifecycle_status = 'PUBLISHED' AND e.visibility = 'PUBLIC' AND g.approval_status = 'APPROVED' AND e.starts_at > NOW() LIMIT 1000"),
    pool.query("SELECT e.id, e.slug, e.title, e.organization_id AS org, g.name, GREATEST(0, ROUND(EXTRACT(EPOCH FROM (e.starts_at - NOW())) / 86400))::int AS left, (SELECT COALESCE(SUM(t.total_quota),0) FROM ticket_tiers t WHERE t.event_id = e.id AND NOT t.hidden)::int AS cap, (SELECT COALESCE(SUM(o.qty),0) FROM market_orders o WHERE o.event_id = e.id AND o.refund_state = 'NONE' AND NOT o.is_test)::int AS sold, (SELECT COALESCE(SUM(o.qty),0) FROM market_orders o WHERE o.event_id = e.id AND o.refund_state = 'NONE' AND NOT o.is_test AND o.paid_at > NOW() - INTERVAL '7 days')::int AS lately FROM events e JOIN organizations g ON g.id = e.organization_id WHERE e.organization_id <> $1 AND e.lifecycle_status = 'PUBLISHED' AND g.approval_status = 'APPROVED' AND e.starts_at > NOW() AND e.starts_at < NOW() + INTERVAL '30 days'", [HOUSE]),
    soft("leads", listLeads(), []), pool.query("SELECT organization_id AS org, MAX(at) AS at FROM organiser_activity WHERE organization_id IS NOT NULL GROUP BY 1"), soft("reports", countOpen(), { open: 0, high: 0 }),
    pool.query("SELECT (SELECT COUNT(*) FROM organiser_ads WHERE status = 'HELD')::int AS ads, (SELECT COUNT(*) FROM (SELECT organization_id FROM market_payouts WHERE status = 'READY' UNION SELECT organization_id FROM payout_requests WHERE status = 'OPEN') p)::int AS payouts, (SELECT COUNT(*) FROM organiser_verifications WHERE status = 'SUBMITTED')::int AS papers, (SELECT COUNT(*) FROM market_orders WHERE bank_matched_at IS NULL AND refund_state = 'NONE' AND NOT is_test AND total_inr > 0)::int AS checking"),
    soft("accounts", getOwnerAccounts(`${today.slice(0, 8)}01`, today), null), soft("meta", callBot<{ connected: boolean; manage?: boolean }>("__ads", "adReady"), { connected: false, manage: false })
  ]);
  const net = (fee: number) => fee / 1.18, win = (from: string, to: string, a: RawAds): Window => { const l = rows.filter((o) => o.day >= from && o.day <= to), s = (f: (o: Sold) => number) => l.reduce((x, o) => x + f(o), 0); return { days: Math.round((Date.parse(to) - Date.parse(from)) / DAY) + 1, own: s((o) => o.own), fees: Math.round(net(s((o) => o.fee))), organisers: s((o) => o.tickets), orders: l.length, passes: s((o) => o.qty), ads: a.connected && a.ads ? Math.round(a.ads.filter((x) => !theirs(x.campaign, mine)).reduce((x, y) => x + y.spend, 0)) : null, costs: Math.round(costs.flatMap((c) => paidOn(c, from, to).map(() => c.amount)).reduce((x, y) => x + y, 0)) }; };
  const f4 = pnl(win(...four, a4), plan.keep), before = pnl(win(...prev, aP), plan.keep), wk = pnl(win(...weekW, aW), plan.keep), mo = pnl(win(...month, aM), plan.keep), sp = speed(f4, before, rows[0]?.day ?? null, today), perOrder = f4.orders ? f4.revenue / f4.orders : 0, buyShare = ins.steps.visitors ? ins.steps.paid / ins.steps.visitors : 0;
  const have = plan.goal ? rows.filter((o) => o.day >= plan.goal!.since).reduce((a, o) => a + o.own + net(o.fee), 0) : 0, goal = plan.goal ? goalView(plan.goal, Math.round(have), sp, today, perOrder, buyShare) : null;
  const seen = new Map(ins.events.map((e) => [e.slug, e])), shop = new Map(items.map((x) => [x.slug, x])), ownOf = (x?: ShopItem) => Boolean(x && !x.oid && (x.speed || x.theme) && !x.test);
  const list: Listing[] = evs.rows.map((e) => { const s = seen.get(String(e.slug)), x = shop.get(String(e.slug)); return { slug: String(e.slug), title: String(e.title), cat: String(e.category), city: String(e.city_slug), day: String(e.day), price: Number(x?.was ?? e.price ?? 0), side: ownOf(x) ? "own" : e.organization_id === HOUSE ? "outside" : "organiser", visitors: s?.visitors ?? 0, form: s?.form ?? 0, paid: s?.paid ?? 0 }; });
  const events = evs.rows.map((e) => { const s = seen.get(String(e.slug)), x = shop.get(String(e.slug)), own = ownOf(x), left = own ? (x!.nights?.reduce((a, n) => a + n.left, 0) ?? x!.left ?? 0) : Math.max(0, e.cap - e.sold); return { slug: String(e.slug), title: String(e.title), city: x?.city ?? x?.town ?? String(e.city_slug), theme: x?.theme ?? String(e.category), day: String(e.day), price: own ? x!.price : Number(e.price ?? 0), left, own, visitors: s?.visitors ?? 0, form: s?.form ?? 0, paid: s?.paid ?? 0, photo: Boolean(e.artwork_url) }; });
  const adList = (ads?.ads ?? []).filter((a) => /^\d+$/.test(a.id)).map((a) => ({ id: a.id, name: a.name, status: a.status, spend: a.spend, clicks: a.clicks, paid: a.paid, sales: a.sales, theirs: theirs(a.campaign, mine), chats: a4.ads?.find((x) => x.id === a.id)?.chats ?? 0 })), payAds = (ads?.pay ?? []).filter((a) => /^\d+$/.test(a.id)).map((a) => ({ id: a.id, name: a.name, status: a.status, spend: a.spend, clicks: a.clicks, paid: a.paid, sales: a.sales, theirs: false })), all = [...adList, ...payAds], ourAds = all.filter((a) => !a.theirs), idleAt = new Map(idle.rows.map((r) => [String(r.org), new Date(r.at).getTime()]));
  const line = ins.timeline.map((t) => t.visitors), past7 = line.slice(-9, -2).sort((a, b) => a - b), week = await soft("week", getInsights("week", HOST, now), null), cloud = await soft("cloud", import("../admin/tech.ts").then((m) => m.getCloud()), { connected: false } as { connected: boolean; data?: { cost: { price: number | null } } });
  const facts: OwnerFacts = {
    today, hour: Number(ist(now).slice(11, 13)), week: wk, four: f4, before, speed: sp, goal, ads: all, adsRead: Boolean(ads?.connected && !ads.error), adsManage: Boolean(ready.connected && ready.manage), adsMonth: mo.ads ?? 0, adHistory: { spend: ourAds.reduce((a, x) => a + x.spend, 0), paid: ourAds.reduce((a, x) => a + x.paid, 0), sales: ourAds.reduce((a, x) => a + x.sales, 0) },
    events, front: (await read<string[]>(FRONT)) ?? [], orgEvents: orgEvs.rows.map((e) => ({ org: String(e.org), orgName: String(e.name), id: String(e.id), title: String(e.title), slug: String(e.slug), daysLeft: e.left, sold: e.sold, cap: e.cap, lately: e.lately })),
    leads: leadList.filter((l) => l.orgId && l.status !== "NOT_CONVERTED").map((l) => ({ org: l.orgId!, brand: l.brand || "An organiser", step: l.step, idle: Math.floor((now - (idleAt.get(l.orgId!) ?? Date.parse(l.last))) / DAY) })), calls: leadList.filter((l) => l.step <= 1 && l.status === "NOT_SPOKEN").length,
    visitors: { yesterday: line.at(-2) ?? 0, usual: past7[Math.floor(past7.length / 2)] ?? 0, filled: week?.steps.filled ?? 0, paid: week?.steps.paid ?? 0, form: week?.steps.form ?? 0, week: week?.steps.visitors ?? 0, buyShare }, costs: costs.filter((c) => !c.end || c.end >= today).map((c) => ({ what: c.what, kind: c.kind, amount: c.amount, monthly: c.monthly })),
    waiting: { ads: wait.rows[0].ads, payouts: wait.rows[0].payouts, papers: wait.rows[0].papers, reports: reports.high, checking: wait.rows[0].checking }, gst: Math.round(acc?.now.gst ?? 0), gaps: gaps(list), cloudUsd: cloud.data?.cost.price ?? null
  };
  const kinds = new Map<string, number>(f4.ads ? [["Ads", f4.ads]] : []); for (const c of costs) for (const _ of paidOn(c, ...four)) { void _; kinds.set(c.kind, (kinds.get(c.kind) ?? 0) + c.amount); }
  return { facts, ranges: [{ name: "7 days", from: weekW[0], to: today, money: wk }, { name: "This month", from: month[0], to: today, money: mo }, { name: "28 days", from: four[0], to: today, money: f4 }, { name: "28 days before", from: prev[0], to: prev[1], money: before }], steps: milestones(rows.map((o) => ({ day: o.day, passes: o.qty, money: o.own + net(o.fee) }))), market: marketOf(list.filter((e) => e.side !== "own")), list, adsError: a4.connected ? a4.error ?? "" : "Meta is not connected", adsConnected: a4.connected, perOrder, costKinds: [...kinds].map(([name, amount]) => ({ name, amount })).sort((a, b) => b.amount - a.amount),
    months: [...rows.reduce((m, o) => { const k = o.day.slice(0, 7), x = m.get(k) ?? { month: k, own: 0, fees: 0 }; x.own += o.own; x.fees += net(o.fee); return m.set(k, x); }, new Map<string, { month: string; own: number; fees: number }>()).values()].slice(-12).map((x) => ({ ...x, fees: Math.round(x.fees) })) };
}

// ---------- doing it ----------
/** Does one thing for real. Every way out of here is written into the log. */
async function perform(org: string, a: Act, id: string): Promise<{ ok: boolean; say?: string; ref?: string; cost?: number }> {
  if (a.do === "stopAd") { const r = await callBot<{ ok: boolean; error?: string }>("__ads", "stopAd", a.id); return { ok: r.ok, say: r.error, ref: a.id }; }
  if (a.do === "front") { await frontNow(a.slugs); return { ok: true }; }
  if (a.do === "tell") {
    const owner = (await (await db()).query("SELECT created_by FROM organizations WHERE id = $1", [a.org])).rows[0]?.created_by as string | undefined; if (!owner) return { ok: false, say: "This organiser has no login." };
    // WhatsApp allows a free message only within a day of theirs; the note in the account is always there
    const [wa, phone] = await Promise.all([tellOrganiser(a.org, a.text), pushTo("USER", [owner])]); return { ok: true, say: wa ? "Sent on WhatsApp." : phone ? "Sent to their phone." : "Shown in their account. WhatsApp only lets us write for free within 24 hours of their message." };
  }
  if (a.do === "ad") {
    const x = (await getShopBridge()?.list() ?? []).find((i) => i.slug === a.slug); if (!x || x.oid || !(x.speed || x.theme)) return { ok: false, say: "This event is not on sale any more." }; const e = (await (await db()).query("SELECT artwork_url, venue_name, date_label FROM events WHERE slug = $1 AND lifecycle_status = 'PUBLISHED'", [a.slug])).rows[0]; if (!e?.artwork_url) return { ok: false, say: "This event has no photo." };
    const text = `${String(x.what || x.name).slice(0, 200)}\n\n📅 ${e.date_label}\n📍 ${e.venue_name}\n🎟️ ${rs(x.price)}\n\nBook in 30 seconds. 21+ only.`; if (RISKY.test(`${x.name} ${text}`)) return { ok: false, say: "Meta may refuse the words of this event, so I did not start it." };
    const start = ist(Date.now() + 15 * 6e4).slice(0, 16), end = ist(Date.now() + 15 * 6e4 + a.days * DAY).slice(0, 16), r = await callBot<{ ok: boolean; campaign?: string; error?: string }>("__ads", "launchAd", { id, title: x.name, text, picture: new URL(String(e.artwork_url), "https://nightlifez.com").href, link: `https://nightlifez.com/events/${a.slug}?utm_content=ad-${id}`, city: a.city === "Bengaluru" ? "Bangalore" : a.city, km: 25, headline: x.name.slice(0, 40), interests: interestsFor("party").map((i) => INTERESTS.find((y) => y.id === i)?.q).filter(Boolean), ageMin: 21, ageMax: 40, gender: 0, budget: adsFor(a.budget), start, end });
    return { ok: r.ok, say: r.error, ref: r.campaign ?? "", cost: a.budget };
  }
  if (a.do === "orgMoney") { const by = (await (await db()).query("SELECT created_by FROM organizations WHERE id = $1", [org])).rows[0]?.created_by; const r = await askForMoney(org, { id: String(by ?? ROBOT.id), email: null, role: "autopilot" }); return { ok: true, say: `${rs(r.asked)} is requested. You hear from us when it is on the way.` }; }
  if (a.do === "orgCode") {
    const e = (await (await db()).query(`SELECT slug, to_char(starts_at AT TIME ZONE 'Asia/Kolkata','YYYY-MM-DD"T"HH24:MI') AS s FROM events WHERE id = $1 AND organization_id = $2 AND lifecycle_status = 'PUBLISHED'`, [a.eventId, org])).rows[0]; if (!e) return { ok: false, say: "This event is not on sale any more." };
    await saveCode(org, a.eventId, { code: a.code, kind: "P", value: a.percent, max: a.max, until: e.s }, { id: ROBOT.id, email: null, role: "autopilot" }); return { ok: true, ref: `${e.slug}?code=${a.code}`, say: `The code ${a.code} works now. Send the link to your groups today.` };
  }
  if (a.do === "orgStop") { await stopAd(org, a.id, ROBOT); return { ok: true, ref: a.id }; }
  const e = (await (await db()).query("SELECT e.title, e.summary, e.category, e.date_label, e.venue_name, g.created_by, (SELECT MIN(t.price_inr) FROM ticket_tiers t WHERE t.event_id = e.id AND NOT t.hidden)::int AS price FROM events e JOIN organizations g ON g.id = e.organization_id WHERE e.id = $1 AND e.organization_id = $2", [a.eventId, org])).rows[0]; if (!e) return { ok: false, say: "This event is gone." };
  const { adText } = await import("../marketplace/adtext.ts"), r = await orderAd(org, { eventId: a.eventId, budget: a.budget, days: a.days, km: 25, text: adText({ title: e.title, about: String(e.summary ?? e.title), when: e.date_label, venueName: e.venue_name, price: e.price ?? 0 }).slice(0, 500), payBy: "SALES", brief: { goal: "tickets", headline: String(e.title).slice(0, 40), interests: interestsFor(String(e.category)) } }, { id: String(e.created_by), email: null, role: "autopilot" });
  return { ok: true, ref: r.id, cost: a.budget, say: "Paid from your ticket money. NIGHTLIFEZ reads it, then it starts." };
}
async function frontNow(slugs: string[]): Promise<void> {
  const pool = await db(), old = (await read<string[]>(FRONT)) ?? []; await write(FRONT, slugs);
  await pool.query("UPDATE events SET is_featured = (slug = ANY($1::text[])), updated_at = NOW() WHERE slug = ANY($2::text[]) AND is_featured IS DISTINCT FROM (slug = ANY($1::text[]))", [slugs, [...new Set([...old, ...slugs])]]);
  const { invalidatePublicCatalog } = await import("../publicCatalog.ts"); invalidatePublicCatalog();
}
/** The autopilot works at these hours, Indian time. */
export const ROUNDS = [9, 12, 15, 18, 21];
export const nextRound = (now: number): number => { const d = new Date(now + 330 * 6e4), h = d.getUTCHours(), r = ROUNDS.find((x) => x > h); d.setUTCHours(r ?? ROUNDS[0]! + 24, 37, 0, 0); /* the hourly job runs at :37 in India; the page must say the real time */ return d.getTime() - 330 * 6e4; };
const clock = (t: number) => { const h = new Date(t + 330 * 6e4).getUTCHours(); return `${h % 12 || 12} ${h < 12 ? "AM" : "PM"}`; };
/** Writes the new decisions down, does what it may, and closes what is not true any more. */
async function carryOut(org: string, drafts: Draft[], plan: Plan, past: Move[], now: number, go: boolean): Promise<{ did: number; wait: number }> {
  const pool = await db(), open = new Map(past.filter((m) => m.state === "WAITS").map((m) => [m.key, m])), news: { id: string; title: string; may: boolean; due: number }[] = []; let did = 0, wait = 0, used = adsOf(past, dayOf(now));
  for (const d of drafts) {
    const buys = d.act?.do === "ad" || d.act?.do === "orgAd", /* the limit is checked once more here, right before money moves */ may = Boolean(plan.auto && d.act && d.power && plan.can[d.power] && (!buys || used + (d.cost ?? 0) <= plan.cap)), was = open.get(d.key), id = was?.id ?? crypto.randomBytes(4).toString("hex"); open.delete(d.key);
    const v = [id, org, d.key, d.kind, may, d.level, d.title.slice(0, 220), d.why.slice(0, 900), d.act ? JSON.stringify(d.act) : null, d.tab, d.cost ?? 0, d.expect ?? null, JSON.stringify(d.base ?? {}), d.days ? new Date(now + d.days * DAY) : null];
    await pool.query("INSERT INTO bi_moves (id, org, key, kind, state, auto, level, title, why, act_json, tab, cost_inr, expect_inr, base_json, check_at) VALUES ($1,$2,$3,$4,'WAITS',$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) ON CONFLICT (id) DO UPDATE SET auto = $5, level = $6, title = $7, why = $8, act_json = $9, tab = $10, cost_inr = $11, expect_inr = $12, base_json = $13, check_at = $14", v);
    // it says first what it will do and when, and does it in a later round if it is still right and nobody said no
    const due = may ? was?.due ?? nextRound(now) : null; await pool.query("UPDATE bi_moves SET due_at = $2 WHERE id = $1", [id, due ? new Date(due) : null]);
    if (go && (may ? !was?.due : !was && d.act)) news.push({ id, title: d.title, may, due: due ?? 0 });
    if (may && go && due! <= now) { await act(org, id, d.act!, true, d.days ?? null); did++; if (buys) used += d.cost ?? 0; } else wait++;
  }
  const will = news.filter((n) => n.may), ask = news.filter((n) => !n.may); if (go && news.length) await ring(org, "plan", ask.length ? `Needs your OK: ${ask[0]!.title}` : `At ${clock(will[0]!.due)} I will do this: ${will[0]!.title}`, news.length > 1 ? `And ${news.length - 1} more. Tap to see the plan.` : ask.length ? "One tap is enough." : "Say no if you don't want it.", org === HOUSE ? "/admin#intel" : "/organiser/sell#intel", `plan:${ask[0]?.id ?? will[0]!.id}`);
  if (open.size) await pool.query("UPDATE bi_moves SET state = 'SOLVED', at = NOW() WHERE org = $1 AND state = 'WAITS' AND id = ANY($2::text[])", [org, [...open.values()].map((m) => m.id)]);
  return { did, wait };
}
async function act(org: string, id: string, a: Act, auto: boolean, days: number | null): Promise<void> {
  const pool = await db();
  // taken before it is done: two runs at the same moment can never do one thing twice
  if (!(await pool.query("UPDATE bi_moves SET state = 'DONE', auto = $2, at = NOW(), check_at = CASE WHEN $3::int IS NULL THEN check_at ELSE NOW() + $3::int * INTERVAL '1 day' END WHERE id = $1 AND state = 'WAITS'", [id, auto, days])).rowCount) return;
  const r = await perform(org, a, id).catch((e) => ({ ok: false, say: e instanceof Error ? e.message : String(e), ref: undefined, cost: undefined }));
  await pool.query("UPDATE bi_moves SET state = $2, result = $3, ref = COALESCE($4, ref), cost_inr = COALESCE($5, cost_inr), check_at = CASE WHEN $2 = 'FAILED' THEN NULL ELSE check_at END WHERE id = $1", [id, r.ok ? "DONE" : "FAILED", String(r.say ?? "").slice(0, 300), r.ref ?? null, r.ok ? (r.cost ?? null) : 0]);
  await recordAuditLog({ actorUserId: ROBOT.id, actorEmail: null, actorRole: "autopilot", action: `AUTOPILOT_${a.do.toUpperCase()}_${r.ok ? "DONE" : "FAILED"}`, targetType: "organization", targetId: org, afterJson: { id, auto, ...a, text: undefined, say: r.say } } as Parameters<typeof recordAuditLog>[0]).catch(() => {});
  if (!r.ok) console.error("[intel] could not", a.do, id, r.say);
}
/** A person taps "Do it", "No" or "Undo". */
export async function answerMove(org: string, id: string, what: string, actor: Actor): Promise<void> {
  const pool = await db(), r = (await pool.query("SELECT * FROM bi_moves WHERE id = $1 AND org = $2", [id, org])).rows[0]; if (!r) throw new Error("This step is gone. Please load the page again."); const m = toMove(r), log = (action: string) => recordAuditLog({ actorUserId: actor.id, actorEmail: actor.email, actorRole: actor.role, action, targetType: "bi_move", targetId: id });
  if (what === "no" || what === "done") { if (m.state !== "WAITS") throw new Error("This is decided already."); await pool.query("UPDATE bi_moves SET state = $2, at = NOW() WHERE id = $1 AND state = 'WAITS'", [id, what === "no" ? "DISMISSED" : "DONE"]); return void (await log(what === "no" ? "ADVICE_REFUSED" : "ADVICE_FOLLOWED")); }
  if (what === "do") { if (m.state !== "WAITS" || !m.act) throw new Error("This is decided already."); await log("ADVICE_DONE_BY_TAP"); await act(org, id, m.act, false, m.check ? Math.max(1, Math.round((m.check - m.at) / DAY)) : null); const s = (await pool.query("SELECT state, result FROM bi_moves WHERE id = $1", [id])).rows[0]; if (s.state === "FAILED") throw new Error(s.result || "It did not work. Please try again later."); return; }
  if (what !== "undo") throw new Error("Unknown action.");
  if (m.state !== "DONE" || !m.act || !canUndo(m)) throw new Error("This cannot be undone any more.");
  if (m.act.do === "stopAd") { const x = await callBot<{ ok: boolean; error?: string }>("__ads", "adOn", m.act.id); if (!x.ok) throw new Error(x.error || "Meta did not switch the ad on again."); }
  else if (m.act.do === "ad") { const x = await callBot<{ ok: boolean; error?: string }>("__ads", "stopAd", m.ref); if (!x.ok) throw new Error(x.error || "Meta did not stop the ad."); }
  else if (m.act.do === "front") await frontNow([]);
  await pool.query("UPDATE bi_moves SET state = 'UNDONE' WHERE id = $1", [id]); await log("AUTOPILOT_UNDONE");
}
export const canUndo = (m: Move) => m.state === "DONE" && Date.now() - m.at < 14 * DAY && !m.verdict && (m.act?.do === "stopAd" || (m.act?.do === "ad" && Boolean(m.ref)) || m.act?.do === "front");

// ---------- checking itself ----------
async function review(org: string, past: Move[], plan: Plan, now: number): Promise<number> {
  const pool = await db(), due = past.filter((m) => (m.state === "DONE" || m.state === "UNDONE") && !m.verdict && m.check && m.check <= now && Object.keys(m.base).length); let n = 0; if (!due.length) return 0;
  const week = org === HOUSE && due.some((m) => m.act?.do === "front") ? await soft("week", getInsights("week", HOST, now), null) : null, leads = due.some((m) => m.key.startsWith("lead:")) ? await soft("leads", listLeads(), []) : [], orgAds = due.some((m) => m.act?.do === "orgAd" || m.act?.do === "orgStop") ? await listAds(org) : [];
  for (const m of due.slice(0, 40)) {
    const a: After = {}, since = new Date(m.at), eventId = m.act?.do === "tell" ? m.act.event : m.act?.do === "orgAd" ? m.act.eventId : /^(?:share|ad|tell|code):(.+)$/.exec(m.key)?.[1];
    if (m.act?.do === "stopAd") { const r = (await pool.query("SELECT COUNT(*)::int AS n FROM market_orders WHERE kind = 'TICKET' AND NOT is_test AND refund_state = 'NONE' AND paid_at > $1", [since])).rows[0]; a.perDay = r.n / Math.max(1, (now - m.at) / DAY); }
    else if (m.act?.do === "ad") { if (m.state === "UNDONE") { await pool.query("UPDATE bi_moves SET check_at = NULL WHERE id = $1", [m.id]); continue; } const r = m.ref ? await soft("result", callBot<Record<string, { spend?: number; error?: string }>>("__ads", "adResults", [m.ref]), {}) : {}, x = r[m.ref]; if (!x || x.error) continue; const s = (await pool.query("SELECT COUNT(*)::int AS n, COALESCE(SUM(total_inr),0)::int AS inr FROM market_orders WHERE src = $1 AND NOT is_test AND refund_state = 'NONE'", [`ad-${m.id}`])).rows[0]; a.spend = Math.round(Number(x.spend ?? 0) * (1 + AD_GST / 100)); a.sales = s.inr; a.paid = s.n; }
    else if (m.act?.do === "orgAd") { const x = orgAds.find((y) => y.id === m.ref); if (!x || !["DONE", "STOPPED"].includes(x.status)) { if (x?.status === "REFUSED") await pool.query("UPDATE bi_moves SET check_at = NULL WHERE id = $1", [m.id]); continue; } a.spend = Math.round(x.spend * (1 + AD_GST / 100)); a.sales = x.sales; a.paid = x.tickets; }
    else if (m.act?.do === "orgCode") { const s = (await pool.query("SELECT COALESCE(SUM(qty),0)::int AS n, COALESCE(SUM(tickets_inr),0)::int AS inr FROM market_orders WHERE event_id = $1 AND promo = $2 AND NOT is_test AND refund_state = 'NONE' AND paid_at > $3", [m.act.eventId, m.act.code, since])).rows[0]; a.paid = s.n; a.sales = s.inr; }
    else if (m.act?.do === "orgStop") { const x = orgAds.find((y) => y.id === (m.act as { id: string }).id); a.spend = x?.spend; }
    else if (m.act?.do === "front") { if (!week) continue; a.form = week.steps.form; a.week = week.steps.visitors; }
    else if (m.base.step !== undefined) a.step = leads.find((l) => m.key.includes(`:${l.orgId}:`))?.step;
    else if (m.base.sold !== undefined && eventId) a.sold = (await pool.query("SELECT COALESCE(SUM(qty),0)::int AS n FROM market_orders WHERE event_id = $1 AND NOT is_test AND refund_state = 'NONE'", [eventId])).rows[0].n;
    const v = judge(m, a, (plan.keep ?? 100) / 100); if (!v.verdict) continue; n++;
    await pool.query("UPDATE bi_moves SET verdict = $2, result = $3, lesson = $4, gain_inr = $5 WHERE id = $1", [m.id, v.verdict, [m.act?.do === "tell" ? m.result : "", v.result].filter(Boolean).join(" ").slice(0, 400), v.lesson, v.gain]);
    if (v.verdict === "WRONG" && m.act?.do === "front" && m.state === "DONE") await frontNow([]);
  }
  return n;
}

// ---------- what the page shows ----------
export interface Check { name: string; tone: "good" | "wait" | "bad" | ""; say: string; tab: string }
export interface Shown extends Omit<Move, "act" | "base" | "ref" | "at" | "check" | "due"> { at: string; check: string | null; can: boolean; undo: boolean; does: string; /** when the autopilot does it by itself */ due: string | null; /** a link to send to people */ share: string; /** the exact message, for reading before it goes out */ text: string }
export interface MarketView { today: MarketDay; before: { day: string; data: MarketDay } | null; gaps: Gap[]; rivals: Rival[]; sides: { own: number; organiser: number; outside: number } }
export interface IntelView { side: "owner" | "organiser"; at: string; plan: Plan; checks: Check[]; waits: Shown[]; log: Shown[]; card: { made: number; right: number; wrong: number; gain: number; strict: number; brave: number }; ranges: Range[]; costKinds: { name: string; amount: number }[]; months: { month: string; own: number; fees: number }[]; speed: Speed | null; goal: GoalView | null; steps: Step[]; market: MarketView; /** next round of the autopilot */ next: string; dues: Due[]; notes: string[]; adsUsed: number; best: { weekday: string; hour: string } | null; push: { title: string; day: string; city: string; visitors: number; paid: number; left: number }[] }
const DOES: Record<Act["do"], string> = { stopAd: "Stop it", ad: "Start the ad", front: "Show them first", tell: "Send it", orgAd: "Order the ad", orgStop: "Stop it", orgCode: "Make the code", orgMoney: "Request it" };
export const show = (m: Move): Shown => { const { act: a, base: _b, ref: _r, at, check, due, ...x } = m; void _b; void _r; return { ...x, at: new Date(at).toISOString(), check: check ? new Date(check).toISOString() : null, can: m.state === "WAITS" && Boolean(a), undo: canUndo(m), does: a ? DOES[a.do] : "", due: m.state === "WAITS" && m.auto && due ? new Date(due).toISOString() : null, share: a?.do === "orgCode" && m.state === "DONE" && m.ref ? `https://nightlifez.com/events/${m.ref}` : "", text: a?.do === "tell" ? a.text : "" }; };
async function marketView(list: Listing[], today: string, city: string | null, g: Gap[]): Promise<MarketView> {
  const old = (await (await db()).query("SELECT to_char(day,'YYYY-MM-DD') AS day, data FROM bi_days WHERE org = 'market' AND day <= $1::date - 6 ORDER BY day DESC LIMIT 1", [today])).rows[0], out = city ? list.filter((e) => e.city === city) : list, n = (s: Listing["side"]) => out.filter((e) => e.side === s).length;
  return { today: marketOf(out.filter((e) => e.side !== "own")), before: old ? { day: String(old.day), data: old.data as MarketDay } : null, gaps: g, rivals: RIVALS, sides: { own: n("own"), organiser: n("organiser"), outside: n("outside") } };
}
function ownerChecks(f: OwnerFacts, adsError: string): Check[] {
  const p = f.four, b = f.before, up = f.speed?.change ?? null, ads = f.adHistory, back100 = ads.spend ? Math.round((ads.sales / ads.spend) * 100) : 0, w = f.waiting;
  return [
    { name: "Sales", tab: "results", tone: !p.revenue ? "bad" : up === null ? "" : up >= 0 ? "good" : up > -20 ? "wait" : "bad", say: !p.revenue ? "No sale in 28 days" : up === null ? `${rs(p.revenue)} in 28 days, too new to compare` : `${rs(p.revenue)} in 28 days, ${up >= 0 ? "+" : "−"}${Math.abs(up)}%` },
    { name: "Profit", tab: "results", tone: p.profit === null ? "" : p.profit >= 0 ? "good" : "bad", say: p.profit === null ? "Not known: tell me what you keep from a pass" : `${p.profit < 0 ? "−" : ""}${rs(Math.abs(p.profit))} in 28 days${p.margin === null ? "" : `, ${p.margin} of every ₹100`}` },
    { name: "Ads", tab: "ads", tone: adsError ? "bad" : !ads.spend ? "" : back100 >= 150 ? "good" : back100 >= 100 ? "wait" : "bad", say: adsError || (!ads.spend ? "No ad in 30 days" : `₹100 of ads bring ₹${back100} of sales`) },
    { name: "Visitors", tab: "behaviour", tone: f.visitors.usual < 10 ? "" : f.visitors.yesterday >= f.visitors.usual * 0.8 ? "good" : f.visitors.yesterday >= f.visitors.usual * 0.55 ? "wait" : "bad", say: `${f.visitors.yesterday} yesterday, usually ${f.visitors.usual}` },
    { name: "Bookings", tab: "behaviour", tone: f.visitors.filled >= 8 && !f.visitors.paid ? "bad" : f.visitors.paid ? "good" : "", say: `${f.visitors.filled} filled the form, ${f.visitors.paid} paid, 7 days` },
    { name: "Organisers", tab: "organisers", tone: w.payouts || w.papers ? "wait" : "good", say: w.payouts || w.papers ? `${w.payouts} wait for money, ${w.papers} for your check` : "Nobody waits for you" },
    { name: "Problems", tab: "reports", tone: w.reports ? "bad" : "good", say: w.reports ? `${w.reports} urgent` : "No urgent report" }
  ];
}
const VIEW = (org: string) => `bi_view:${org}`;
type Kept = Omit<IntelView, "plan" | "waits" | "log" | "card" | "adsUsed" | "dues" | "next">;
/** The page of one side. Facts are worked out at most every 30 minutes; decisions and settings are always fresh. */
export async function getView(org: string, fresh = false): Promise<IntelView> {
  const now = Date.now(), plan = await getPlan(org); let k = await read<Kept>(VIEW(org)); // opening the page only reads; what the autopilot may do alone it does in its own rounds
  if (!k || fresh || now - Date.parse(k.at) > 30 * 6e4) { await think(org, now, fresh).catch((e) => { if (!k || fresh) throw e; console.error("[intel] page", e instanceof Error ? e.message : e); /* the last good page is better than none, and it says its time */ }); k = (await read<Kept>(VIEW(org)))!; }
  const past = await moves(org), m = mind(past, now), today = dayOf(now);
  return { ...k, goal: plan.goal && k.goal && k.goal.amount === plan.goal.amount && k.goal.by === plan.goal.by ? k.goal : null, plan, waits: past.filter((x) => x.state === "WAITS").sort((a, b) => a.level - b.level || b.at - a.at).map(show), log: past.filter((x) => x.state !== "WAITS" && x.state !== "SOLVED").slice(0, 200).map(show), card: { made: m.made, right: m.right, wrong: m.wrong, gain: m.gain, strict: m.strict, brave: m.brave }, adsUsed: adsOf(past, today), next: new Date(nextRound(now)).toISOString(), dues: soon(plan, org === HOUSE, today, 120) };
}
/** One full round for one side: check old decisions, gather, decide, act, keep the page. */
export async function think(org: string, now = Date.now(), go = true): Promise<{ judged: number; did: number; wait: number }> {
  const pool = await db(); // one round at a time for each side; a second one a moment later only reads what the first one wrote
  const lock = `bi_lock:${org}`; if (!(await pool.query("INSERT INTO market_settings (key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value = $2 WHERE market_settings.value::bigint < $2::bigint - 120000", [lock, String(now)])).rowCount) { await new Promise((r) => setTimeout(r, 4000)); if (await read(VIEW(org))) return { judged: 0, did: 0, wait: 0 }; }
  try {
    const plan = await getPlan(org), judged = await soft("review", review(org, await moves(org), plan, now), 0), past = await moves(org);
    if (org === HOUSE) {
      const g = await gather(plan, past, now), f = g.facts, r = await carryOut(org, decide(f, plan, past, now), plan, past, now, go), rows = g.list.filter((e) => e.side !== "outside" || e.visitors >= 10);
      await pool.query("INSERT INTO bi_days (day, org, data) VALUES ($1::date,'market',$2) ON CONFLICT (day, org) DO UPDATE SET data = $2", [f.today, JSON.stringify(g.market)]);
      await saveReach(g.list.filter((e) => e.side !== "own").map((e) => ({ city: e.city, cat: e.cat, visitors: e.visitors }))).catch((e) => console.error("[intel] reach", e));
      const notes = [g.adsError ? `Ads: ${g.adsError}. Their cost is missing in every number here.` : "", plan.keep === null && f.four.own ? "Profit is not shown, because it is not known what you keep from one of your own passes." : "", f.waiting.checking ? `${f.waiting.checking} payments still wait for the bank check. They are counted as sales.` : ""].filter(Boolean);
      const kept: Kept = { side: "owner", at: new Date(now).toISOString(), checks: ownerChecks(f, g.adsError), ranges: g.ranges, costKinds: g.costKinds, months: g.months, speed: f.speed, goal: f.goal, steps: g.steps, market: await marketView(g.list, f.today, null, f.gaps), notes, best: await bestTime(null), push: rows.sort((a, b) => b.visitors + 20 * b.paid - (a.visitors + 20 * a.paid)).slice(0, 10).map((e) => ({ title: e.title, day: e.day, city: e.city, visitors: e.visitors, paid: e.paid, left: f.events.find((x) => x.slug === e.slug)?.left ?? 0 })) };
      await write(VIEW(org), kept); return { judged, ...r };
    }
    const { facts, kept } = await gatherOrg(org, plan, now), r = await carryOut(org, decideOrg(facts, plan, past, now), plan, past, now, go); await write(VIEW(org), kept); return { judged, ...r };
  } finally { await pool.query("DELETE FROM market_settings WHERE key = $1", [lock]).catch(() => {}); }
}
const WD = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"];
/** When people pay, from at least 20 paid orders. */
async function bestTime(org: string | null): Promise<{ weekday: string; hour: string } | null> {
  const r = (await (await db()).query("SELECT EXTRACT(DOW FROM paid_at AT TIME ZONE 'Asia/Kolkata')::int AS d, EXTRACT(HOUR FROM paid_at AT TIME ZONE 'Asia/Kolkata')::int AS h, COUNT(*)::int AS n FROM market_orders WHERE kind = 'TICKET' AND NOT is_test AND refund_state = 'NONE' AND ($1::text IS NULL OR organization_id = $1) GROUP BY 1,2", [org])).rows as { d: number; h: number; n: number }[]; if (r.reduce((a, x) => a + x.n, 0) < 20) return null;
  const top = (k: "d" | "h") => [...r.reduce((m, x) => m.set(x[k], (m.get(x[k]) ?? 0) + x.n), new Map<number, number>())].sort((a, b) => b[1] - a[1])[0]![0], h = top("h"); return { weekday: WD[top("d")]!, hour: `${h % 12 || 12} ${h < 12 ? "AM" : "PM"}` };
}

// ---------- facts for one organiser: only his own numbers, and the market without names ----------
async function gatherOrg(org: string, plan: Plan, now: number): Promise<{ facts: OrgFacts; kept: Kept }> {
  const today = dayOf(now), pool = await db(), w = (a: string, b: string) => getAccounts(org, a, b), four = [back(today, 27), today] as const, prev = [back(today, 55), back(today, 28)] as const, month = [`${today.slice(0, 8)}01`, today] as const, week = [back(today, 6), today] as const;
  const [s, a4, aP, aM, aW, q, ads, bal, people, g, evs, hist, seen] = await Promise.all([getSales(org, null, 90, now), w(...four), w(...prev), w(...month), w(...week), w(back(today, 364), today), listAds(org), soft("balance", organiserBalance(org), null), customerSummary(org), pool.query("SELECT approval_status FROM organizations WHERE id = $1", [org]),
    pool.query("SELECT e.slug, e.title, e.category, e.city_slug, e.organization_id, to_char(e.starts_at AT TIME ZONE 'Asia/Kolkata','YYYY-MM-DD') AS day, (SELECT MIN(t.price_inr) FROM ticket_tiers t WHERE t.event_id = e.id AND NOT t.hidden)::int AS price FROM events e JOIN organizations g ON g.id = e.organization_id WHERE e.lifecycle_status = 'PUBLISHED' AND e.visibility = 'PUBLIC' AND g.approval_status = 'APPROVED' AND e.starts_at > NOW() LIMIT 1000"),
    pool.query("SELECT to_char(paid_at AT TIME ZONE 'Asia/Kolkata','YYYY-MM-DD') AS day, qty, tickets_inr AS inr FROM market_orders WHERE organization_id = $1 AND kind = 'TICKET' AND NOT is_test AND refund_state = 'NONE' ORDER BY paid_at", [org]), soft("views", getInsights("month", HOST, now), null)]);
  const win = (n: number, a: typeof a4): Window => ({ days: n, own: a.totals.sales - a.totals.refunds + a.totals.income, fees: 0, organisers: 0, orders: a.totals.orders, passes: a.totals.tickets, ads: a.totals.adCosts, costs: a.totals.costs }), f4 = pnl(win(28, a4), 100), before = pnl(win(28, aP), 100), rows = hist.rows as { day: string; qty: number; inr: number }[], sp = speed(f4, before, rows[0]?.day ?? null, today);
  const have = plan.goal ? rows.filter((o) => o.day >= plan.goal!.since).reduce((a, o) => a + o.inr, 0) : 0, goal = plan.goal ? goalView(plan.goal, have, sp, today, f4.orders ? f4.revenue / f4.orders : 0, 0) : null, by = new Map((seen?.events ?? []).map((e) => [e.slug, e]));
  const list: Listing[] = evs.rows.map((e) => { const x = by.get(String(e.slug)); return { slug: String(e.slug), title: e.organization_id === org ? String(e.title) : "", cat: String(e.category), city: String(e.city_slug), day: String(e.day), price: Number(e.price ?? 0), side: e.organization_id === org ? "own" : "outside", visitors: x?.visitors ?? 0, form: x?.form ?? 0, paid: 0 }; }), cities = list.filter((e) => e.side === "own").map((e) => e.city), city = cities[0] ?? null, gp = gaps(city ? list.filter((e) => e.city === city) : list), best = await bestTime(org);
  const price = new Map(s.types.filter((t) => t.price).map((t) => [t.event, t.price] as const).reverse());
  const facts: OrgFacts = { today, org, month: { sales: aM.totals.sales, costs: aM.totals.costs, ads: aM.totals.adCosts, profit: aM.totals.profit, refunds: aM.totals.refunds }, quarter: { sales: q.totals.sales, costs: q.totals.costs, ads: q.totals.adCosts, profit: q.totals.profit }, forecast: s.forecast.map((e) => ({ id: e.id, title: e.title, sold: e.sold, cap: e.cap, daysLeft: e.daysLeft, perDay: e.perDay, expected: e.expected, early: e.how === "too early", price: price.get(e.title) ?? 0 })),
    ads: ads.map((a) => ({ id: a.id, event: a.event, spend: a.spend, budget: a.ads, tickets: a.tickets, sales: a.sales, clicks: a.clicks, running: a.status === "RUNNING" })), canAsk: bal?.canAsk ?? 0, sure: bal?.sure ?? 0, costsTyped: q.entries.filter((e) => e.kind === "COST").length, past: q.events.filter((e) => e.id && e.day && e.day < today).map((e) => ({ name: e.name, profit: e.profit, sales: e.sales - e.refunds + e.income, costs: e.costs + e.ads, tickets: e.tickets, day: e.day })), approved: g.rows[0]?.approval_status === "APPROVED", gaps: gp, repeat: { buyers: people.buyers, back: people.back }, best, goal };
  const kinds = new Map<string, number>(f4.ads ? [["Ads", f4.ads]] : []); for (const e of a4.entries) if (e.kind === "COST") kinds.set(e.category, (kinds.get(e.category) ?? 0) + e.amount);
  const up = sp?.change ?? null, risk = s.forecast.filter((e) => e.how !== "too early" && e.expected < e.cap * 0.6 && e.daysLeft <= 10).length, spent = ads.reduce((a, x) => a + x.spend * 1.18, 0), got = ads.reduce((a, x) => a + x.sales, 0), back100 = spent ? Math.round((got / spent) * 100) : 0;
  const checks: Check[] = [
    { name: "Sales", tab: "numbers", tone: !f4.revenue ? "bad" : up === null ? "" : up >= 0 ? "good" : up > -20 ? "wait" : "bad", say: !f4.revenue ? "No sale in 28 days" : `${rs(f4.revenue)} in 28 days${up === null ? "" : `, ${up >= 0 ? "+" : "−"}${Math.abs(up)}%`}` }, { name: "Profit", tab: "money", tone: !facts.costsTyped ? "" : (f4.profit ?? 0) >= 0 ? "good" : "bad", say: !facts.costsTyped ? "Type your costs, then I can tell you" : `${(f4.profit ?? 0) < 0 ? "−" : ""}${rs(Math.abs(f4.profit ?? 0))} in 28 days` },
    { name: "Events on sale", tab: "events", tone: !s.forecast.length ? "bad" : risk ? "wait" : "good", say: !s.forecast.length ? "Nothing on sale" : risk ? `${risk} of ${s.forecast.length} sell too slowly` : `${s.forecast.length}, all on their way` }, { name: "Ads", tab: "ads", tone: !spent ? "" : back100 >= 150 ? "good" : back100 >= 100 ? "wait" : "bad", say: !spent ? "No ad yet" : `₹100 of ads bring ₹${back100} of tickets` },
    { name: "Guests who came", tab: "door", tone: people.sold < 20 ? "" : people.came / people.sold >= 0.75 ? "good" : "wait", say: people.sold ? `${people.came} of ${people.sold}` : "Shows after your first event" }, { name: "Your money", tab: "money", tone: facts.canAsk ? "wait" : "good", say: facts.canAsk ? `${rs(facts.canAsk)} is ready for you` : "Nothing open" }];
  const months = [...rows.reduce((m, o) => m.set(o.day.slice(0, 7), (m.get(o.day.slice(0, 7)) ?? 0) + o.inr), new Map<string, number>())].slice(-12).map(([m, own]) => ({ month: m, own, fees: 0 }));
  return { facts, kept: { side: "organiser", at: new Date(now).toISOString(), checks, ranges: [{ name: "7 days", from: week[0], to: today, money: pnl(win(7, aW), 100) }, { name: "This month", from: month[0], to: today, money: pnl(win(Number(today.slice(8)), aM), 100) }, { name: "28 days", from: four[0], to: today, money: f4 }, { name: "28 days before", from: prev[0], to: prev[1], money: before }], costKinds: [...kinds].map(([name, amount]) => ({ name, amount })).sort((a, b) => b.amount - a.amount), months, speed: sp, goal, steps: milestones(rows.map((o) => ({ day: o.day, passes: o.qty, money: o.inr }))), market: await marketView(list, today, city, gp), notes: facts.costsTyped ? [] : ["Your costs are not typed yet, so the profit here is only sales minus ads."], best, push: s.forecast.slice(0, 10).map((e) => ({ title: e.title, day: e.when, city: "", visitors: 0, paid: e.sold, left: e.cap - e.sold })) } };
}

// ---------- the clock ----------
/** Called every hour. The owner's round runs every 3 hours from 9 to 21, each organiser's once a day (every round if his autopilot is on), and one short message goes out in the morning. */
export async function intelSweep(now = Date.now()): Promise<Record<string, unknown> | null> {
  const h = Number(ist(now).slice(11, 13)), today = dayOf(now), slot = h >= 23 ? "" : String(ROUNDS.filter((r) => r <= h).at(-1) ?? "").padStart(2, "0"); if (!Number(slot)) return null;
  const pool = await db(), first = async (key: string, v: string) => Boolean((await pool.query("INSERT INTO market_settings (key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value = $2 WHERE market_settings.value <> $2", [key, v])).rowCount), out: Record<string, unknown> = {};
  if (await first("bi_slot", `${today} ${slot}`)) out.owner = await think(HOUSE, now, Boolean(await read(VIEW(HOUSE))) /* the very first round only gives advice, so a person sees it before anything is done */).catch((e) => { console.error("[intel] owner", e instanceof Error ? e.message : e); return "failed"; });
  // a few organisers an hour, so the other hourly work is never late
  const orgs = (await pool.query("SELECT g.id FROM organizations g WHERE g.id <> $1 AND g.created_by IS NOT NULL AND g.approval_status = 'APPROVED' AND EXISTS (SELECT 1 FROM events e WHERE e.organization_id = g.id AND e.lifecycle_status <> 'DRAFT') AND COALESCE((SELECT value FROM market_settings WHERE key = 'bi_org_day:' || g.id),'') <> CASE WHEN (SELECT value FROM market_settings WHERE key = 'bi_plan:' || g.id) LIKE '%\"auto\":true%' THEN $3 ELSE $2 END ORDER BY g.id LIMIT 12", [HOUSE, today, `${today} ${slot}`])).rows as { id: string }[]; let n = 0;
  for (const o of orgs) if (await first(`bi_org_day:${o.id}`, (await getPlan(o.id)).auto ? `${today} ${slot}` : today)) { await tips(o.id, today).catch((e) => console.error("[intel] tip", e instanceof Error ? e.message : e)); await think(o.id, now).then(() => n++).catch((e) => console.error("[intel] organiser", e instanceof Error ? e.message : e)); }
  out.organisers = n;
  if (slot === "09" && (await getPlan(HOUSE)).can.brief && (await first("bi_brief", today))) out.brief = await brief(now).catch((e) => { console.error("[intel] brief", e instanceof Error ? e.message : e); return false; });
  await pool.query("DELETE FROM bi_days WHERE day < CURRENT_DATE - 400"); await pool.query("DELETE FROM notices WHERE at < NOW() - INTERVAL '60 days'"); return out;
}
/** One tip a day at most: what is missing on the page of the next event, and only if it is worth something. */
async function tips(org: string, today: string): Promise<void> {
  const l = (await listOrganiserEvents(org)).filter((e) => e.status === "PUBLISHED" && !e.over && e.sold < e.tickets && Date.parse(e.starts) - Date.parse(today) > 2 * DAY).sort((a, b) => a.starts.localeCompare(b.starts)), pool = await db();
  for (const e of l.slice(0, 5)) { const s = evScore(e), m = s.missing[0]; if (s.score >= 85 || !m || m.points < 5) continue; if ((await pool.query("SELECT 1 FROM notices WHERE org = $1 AND kind = 'tip' AND (ref = $2 OR (ref LIKE $3 AND at > NOW() - INTERVAL '3 days'))", [org, `tip:${e.id}:${m.key}`, `tip:${e.id}:%`])).rowCount) continue; await ring(org, "tip", `${e.title}: score ${s.score} of 100`, `+${m.points} for ${m.name.toLowerCase()}. ${m.why}`, "/organiser/sell#events", `tip:${e.id}:${m.key}`); return; }
}
/** The morning in a few lines, to the owner's own WhatsApp. */
async function brief(now: number): Promise<boolean> {
  const v = await getView(HOUSE), d = v.log.filter((m) => m.auto && now - Date.parse(m.at) < 26 * 36e5), w = v.waits.filter((m) => m.level === 1).slice(0, 3), bad = v.checks.filter((c) => c.tone === "bad"), y = v.ranges[0]!.money;
  const t = [`☀️ Good morning. NIGHTLIFEZ today`, `7 days: ${rs(y.revenue)} income, ${y.passes} passes${y.profit === null ? "" : `, ${y.profit < 0 ? "−" : ""}${rs(Math.abs(y.profit))} profit`}`, bad.length ? `Look at: ${bad.map((c) => `${c.name} (${c.say})`).join("; ")}` : "Everything is in control.", d.length ? `I did ${d.length}: ${d.slice(0, 3).map((m) => m.title).join("; ")}` : "", w.length ? `You decide:\n${w.map((m) => `• ${m.title}`).join("\n")}` : "", "https://nightlifez.com/admin#intel"].filter(Boolean).join("\n\n");
  await callBot("__asks", "toOwner", t.slice(0, 1500)); return true;
}
