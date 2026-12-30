import { type Due, dues, type Gst } from "./dates.ts";
import type { Gap } from "./market.ts";

/**
 * The thinking part: facts in, decisions out. No database and no clock in here, so every rule can be tested.
 * It decides with fixed rules on our own counted numbers. It never invents a number: without enough facts it says so and asks.
 */
export interface Goal { amount: number; by: string; since: string }
export type Power = "stop" | "ads" | "front" | "tell" | "brief";
export interface Plan { auto: boolean; can: Record<Power, boolean>; /** the most it may spend on ads in one month, in rupees with GST */ cap: number; /** of ₹100 from an own pass, what stays after the club or partner is paid */ keep: number | null; gst: Gst; tds: boolean; company: boolean; goal: Goal | null }
export const OWNER_PLAN: Plan = { auto: true, can: { stop: true, ads: true, front: true, /* the words go to other people, so a person switches this on after reading them */ tell: false, brief: true }, cap: 0, keep: null, gst: "", tds: false, company: false, goal: null };
/** An organiser's money and ads are his own: nothing happens by itself until he switches it on. */
export const ORG_PLAN: Plan = { ...OWNER_PLAN, auto: false, keep: 100 };

export type Act = { do: "stopAd"; id: string; name: string } | { do: "ad"; slug: string; title: string; budget: number; days: number; theme: string; city: string } | { do: "front"; slugs: string[] } | { do: "tell"; org: string; text: string; event?: string } | { do: "orgAd"; eventId: string; budget: number; days: number } | { do: "orgStop"; id: string } | { do: "orgCode"; eventId: string; code: string; percent: number; max: number; until: string } | { do: "orgMoney" };
export type State = "WAITS" | "DONE" | "DISMISSED" | "FAILED" | "UNDONE" | "SOLVED";
export type Verdict = "" | "RIGHT" | "WRONG" | "NO EFFECT";
export interface Move { id: string; key: string; kind: string; state: State; auto: boolean; level: 1 | 2 | 3; title: string; why: string; act: Act | null; tab: string; cost: number; expect: number | null; base: Record<string, number>; at: number; check: number | null; result: string; verdict: Verdict; lesson: string; gain: number | null; ref: string; /** when the autopilot does it. Until then a person can say no */ due: number | null }
/** A decision that is not made yet. auto: it may be done without a person. days: when its result is judged. rest: days before the same thing may come again. */
export interface Draft { key: string; kind: string; level: 1 | 2 | 3; title: string; why: string; tab: string; act?: Act; power?: Power; cost?: number; expect?: number | null; base?: Record<string, number>; days?: number; rest?: number }

export interface Window { days: number; /** money for passes that are ours alone */ own: number; /** our fee without GST */ fees: number; /** ticket money of organisers, never ours */ organisers: number; orders: number; passes: number; ads: number | null; costs: number }
export interface Pnl extends Window { revenue: number; partners: number | null; spent: number; /** null: the partners' share is not known */ profit: number | null; margin: number | null }
const r0 = Math.round;
export function pnl(w: Window, keep: number | null): Pnl {
  const partners = w.own === 0 ? 0 : keep === null ? null : r0(w.own * (1 - keep / 100)), revenue = r0(w.own + w.fees), spent = r0((w.ads ?? 0) + w.costs), profit = partners === null ? null : revenue - partners - spent;
  return { ...w, revenue, partners, spent, profit, margin: profit === null || !revenue ? null : r0((profit / revenue) * 100) };
}
export interface Speed { perDay: number; year: number; /** change to the four weeks before, in percent */ change: number | null; days: number }
/** What comes in a year if every day goes like the last four weeks. Needs seven days of sales. */
export function speed(now: Pnl, before: Pnl, firstSale: string | null, today: string): Speed | null {
  if (!firstSale || !now.revenue) return null; const alive = r0((Date.parse(today) - Date.parse(firstSale)) / 864e5) + 1, days = Math.min(now.days, alive); if (days < 7) return null;
  const perDay = now.revenue / days; return { perDay: r0(perDay), year: r0(perDay * 365), change: before.revenue && alive >= now.days * 2 ? r0(((now.revenue - before.revenue) / before.revenue) * 100) : null, days };
}
export interface GoalView { amount: number; by: string; since: string; have: number; left: number; daysLeft: number; needPerDay: number; nowPerDay: number; share: number; /** where today's speed ends */ ends: number | null; passes: number | null; visitors: number | null; onTrack: boolean | null }
export function goalView(g: Goal, have: number, sp: Speed | null, today: string, perOrder: number, buyShare: number): GoalView {
  const daysLeft = Math.max(0, r0((Date.parse(g.by) - Date.parse(today)) / 864e5) + 1), left = Math.max(0, g.amount - have), needPerDay = daysLeft ? Math.ceil(left / daysLeft) : left, now = sp?.perDay ?? 0, ends = sp ? r0(have + now * daysLeft) : null, orders = perOrder ? needPerDay / perOrder : null;
  return { ...g, have, left, daysLeft, needPerDay, nowPerDay: now, share: g.amount ? Math.min(100, r0((have / g.amount) * 100)) : 0, ends, passes: orders === null ? null : Math.ceil(orders * 7), visitors: orders === null || !buyShare ? null : Math.ceil(orders / buyShare), onTrack: ends === null ? null : ends >= g.amount };
}
export interface Step { name: string; at: string | null; /** 0 to 100 */ share: number }
/** Milestones, read from the order list. `rows` oldest first. */
export function milestones(rows: { day: string; passes: number; money: number }[]): Step[] {
  const P = [1, 10, 50, 100, 250, 500, 1000, 2500, 5000, 10000], M = [1e4, 5e4, 1e5, 2.5e5, 5e5, 1e6, 2.5e6, 5e6, 1e7], out: Step[] = []; let p = 0, m = 0; const pa = new Map<number, string>(), ma = new Map<number, string>();
  for (const r of rows) { p += r.passes; m += r.money; for (const x of P) if (p >= x && !pa.has(x)) pa.set(x, r.day); for (const x of M) if (m >= x && !ma.has(x)) ma.set(x, r.day); }
  const take = (l: number[], at: Map<number, string>, have: number, name: (n: number) => string) => { const next = l.findIndex((x) => !at.has(x)); for (const x of l.slice(0, next < 0 ? l.length : next + 1)) out.push({ name: name(x), at: at.get(x) ?? null, share: Math.min(100, Math.floor((have / x) * 100)) }); };
  take(P, pa, p, (n) => (n === 1 ? "First pass sold" : `${n.toLocaleString("en-IN")} passes sold`)); take(M, ma, m, (n) => `₹${n.toLocaleString("en-IN")} in sales`); return out;
}

export interface AdFact { id: string; name: string; status: string; spend: number; clicks: number; paid: number; sales: number; /** an organiser paid for this one */ theirs: boolean; /** WhatsApp chats Meta counted; a sale made there may not be matched to the ad */ chats?: number }
export interface EventFact { slug: string; title: string; city: string; theme: string; day: string; price: number; left: number; own: boolean; visitors: number; form: number; paid: number; photo: boolean }
export interface OrgEvent { org: string; orgName: string; id: string; title: string; slug: string; daysLeft: number; sold: number; cap: number; lately: number }
export interface LeadFact { org: string; brand: string; step: number; idle: number }
export interface OwnerFacts {
  today: string; hour: number; week: Pnl; four: Pnl; before: Pnl; speed: Speed | null; goal: GoalView | null; ads: AdFact[]; adsRead: boolean; adsManage: boolean; adsMonth: number; /** ad spend and paid orders of our own ads, 30 days */ adHistory: { spend: number; paid: number; sales: number };
  events: EventFact[]; front: string[]; orgEvents: OrgEvent[]; leads: LeadFact[]; calls: number; visitors: { yesterday: number; usual: number; filled: number; paid: number; form: number; week: number; buyShare: number }; costs: { what: string; kind: string; amount: number; monthly: boolean }[]; waiting: { ads: number; payouts: number; papers: number; reports: number; checking: number }; gst: number; gaps: Gap[]; cloudUsd: number | null;
}
const rs = (n: number) => `₹${r0(n).toLocaleString("en-IN")}`, plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-IN")} ${n === 1 ? one : many}`, CAT: Record<string, string> = { meetups: "meet-ups", parties: "parties", nightlife: "club nights", experiences: "trips", workshops: "workshops", concerts: "live music", comedy: "comedy" }; const cat = (c: string) => CAT[c] ?? c.replace(/-/g, " "), town = (c: string) => c.replace(/-/g, " ").replace(/\b[a-z]/g, (x) => x.toUpperCase());

/** How strict and how brave it is now, from its own mistakes. */
export interface Mind { strict: number; brave: number; blocked: Set<string>; made: number; right: number; wrong: number; gain: number }
export function mind(past: Move[], now: number): Mind {
  const j = past.filter((m) => m.verdict), last = (kind: string) => j.filter((m) => m.kind === kind).slice(0, 10), stops = last("Stop an ad"), pushes = last("Start an ad"), share = (l: Move[]) => (l.length ? l.filter((m) => m.verdict === "RIGHT").length / l.length : 0.5);
  return { strict: Math.min(3, 1 + 0.5 * stops.filter((m) => m.verdict === "WRONG").length), brave: Math.round((0.5 + share(pushes)) * 100) / 100, blocked: new Set(pushes.filter((m) => m.verdict === "WRONG" && now - m.at < 21 * 864e5 && m.act?.do === "ad").map((m) => (m.act as { theme: string; city: string }).theme + "|" + (m.act as { city: string }).city)), made: past.filter((m) => m.state === "DONE" || m.state === "UNDONE").length, right: j.filter((m) => m.verdict === "RIGHT").length, wrong: j.filter((m) => m.verdict === "WRONG").length, gain: r0(j.reduce((a, m) => a + (m.gain ?? 0), 0)) };
}

/** What the ads it ordered cost in the month of `today`. A stopped one counts in full, so the limit is never passed. */
export const adsOf = (past: Move[], today: string) => past.filter((m) => (m.act?.do === "ad" || m.act?.do === "orgAd") && (m.state === "DONE" || m.state === "UNDONE") && new Date(m.at + 198e5).toISOString().slice(0, 7) === today.slice(0, 7)).reduce((a, m) => a + m.cost, 0);

/** The owner's decisions, most important first. */
export function decide(f: OwnerFacts, plan: Plan, past: Move[], now: number): Draft[] {
  const out: Draft[] = [], m = mind(past, now), keep = plan.keep === null ? null : plan.keep / 100, h = f.adHistory, cpa = h.paid >= 3 ? h.spend / h.paid : null;
  const ours = f.ads.filter((a) => !a.theirs), live = ours.filter((a) => a.status === "ACTIVE");

  // ---- stop what loses. If no ad at all can be matched to a sale, the counting may be broken, and then a person looks first.
  const blind = h.paid === 0 && f.four.orders >= 5, talks = (a: AdFact) => (a.chats ?? 0) >= 3, limit = Math.max(600, cpa ? 2.5 * cpa : 0) * m.strict;
  for (const a of live.filter((x) => x.clicks >= 40 && ((x.paid === 0 && x.spend >= limit) || (keep !== null && x.paid > 0 && x.spend >= 2 * limit && x.sales * keep < x.spend * 0.5))).sort((x, y) => y.spend - x.spend).slice(0, 2))
    out.push({ key: `stop:${a.id}`, kind: "Stop an ad", level: 1, title: `Stop “${a.name}”`, why: `It cost ${rs(a.spend)} and brought ${a.paid ? `only ${rs(a.sales)}` : "no sale"} from ${plural(a.clicks, "tap")}.${cpa ? ` Your other ads need ${rs(cpa)} for one sale.` : ""}${blind ? " But no ad shows any sale while you do sell, so please check it yourself." : talks(a) ? ` But it started ${plural(a.chats!, "WhatsApp chat")}, and a sale made there may be missing here. Please look before you stop it.` : ""}`, tab: "ads", act: { do: "stopAd", id: a.id, name: a.name }, power: blind || talks(a) ? undefined : "stop", base: { spend: a.spend, perDay: r0(f.week.orders / 7 * 100) / 100, others: live.length - 1 }, days: 4, rest: 7 });

  // ---- start an ad for the own event with the best chance
  const engine = past.filter((x) => x.act?.do === "ad" && (x.state === "DONE" || x.state === "UNDONE")), spentNow = adsOf(past, f.today), lost = -engine.filter((x) => x.verdict === "WRONG" && now - x.at < 30 * 864e5).reduce((a, x) => a + Math.min(0, x.gain ?? 0), 0), left = plan.cap - spentNow;
  const good = f.events.filter((e) => e.own && e.photo && e.left >= 5 && e.price > 0 && days(f.today, e.day) >= 3 && days(f.today, e.day) <= 21 && !m.blocked.has(`${e.theme}|${e.city}`) && !engine.some((x) => (x.act as { slug: string }).slug === e.slug && now - x.at < 5 * 864e5));
  const base = f.visitors.buyShare || 0.005, score = (e: EventFact) => ((e.paid + base * 100) / (e.visitors + 100)) * e.price * (e.left > 10 ? 1 : 0.7), best = [...good].sort((a, b) => score(b) - score(a))[0];
  if (best && lost > plan.cap * 0.5 && plan.cap) out.push({ key: "pause-ads", kind: "Stop-loss", level: 1, title: "I stopped starting new ads this month", why: `My ads lost ${rs(lost)} in 30 days. That is more than half of your limit, so I wait until the numbers are better.`, tab: "ads", rest: 14 });
  else if (best) {
    const before = engine.find((x) => (x.act as { theme: string }).theme === best.theme && x.verdict === "RIGHT"), want = before ? before.cost * 1.5 : 900 * m.brave, n = Math.min(5, Math.max(2, days(f.today, best.day) - 1)), budget = Math.floor(Math.max(500, Math.min(want, plan.cap ? Math.min(left, plan.cap * 0.4) : 900)) / 50) * 50, sales = cpa && h.paid ? (budget / cpa) * (h.sales / h.paid) : null, expect = sales === null || keep === null ? null : r0(sales * keep - budget), loses = expect !== null && expect < 0, explored = engine.some((x) => now - x.at < 14 * 864e5);
    const proven = cpa !== null && expect !== null && expect >= 0, ready = proven && plan.cap > 0 && left >= budget && keep !== null && f.adsManage && !(loses && explored), why = `${best.title} on ${best.day.slice(8)}/${best.day.slice(5, 7)} has ${plural(best.left, "place")} left and the best chance to sell: ${plural(best.visitors, "visitor")}, ${best.paid} paid in 30 days. ${before ? `The last ad for this theme was right, so the budget goes up.` : cpa ? `One sale costs about ${rs(cpa)} with your ads.` : "There is no ad history to calculate with. I start it only if you say yes."} ${expect === null ? "" : `Expected after all: ${expect >= 0 ? "+" : "−"}${rs(Math.abs(expect))}.`}`;
    if (loses && explored) out.push({ key: "no-ad", kind: "Save money", level: 3, title: "No new ad this week", why: `At ${rs(cpa!)} for one sale an ad for your best event would lose ${rs(-expect!)}. Better first: a higher price, a bigger group, or more people who finish the booking.`, tab: "ads", rest: 7 });
    else out.push({ key: `ad:${best.slug}`, kind: "Start an ad", level: ready ? 2 : 3, title: `Run a ${rs(budget)} ad for ${best.title}, ${n} days`, why: ready ? why : `${why} ${!plan.cap ? "Set a monthly ad limit under Settings and I start proven ads myself." : keep === null ? "What you keep from one pass is not known, so I ask you each time." : left < budget ? "Your limit for this month is used up." : !proven ? "" : "Meta does not allow us to start ads right now."}`, tab: "ads", act: { do: "ad", slug: best.slug, title: best.title, budget, days: n, theme: best.theme, city: best.city }, power: ready ? "ads" : undefined, cost: budget, expect, base: { visitors: best.visitors, paid: best.paid }, days: n + 2, rest: 5 });
  }

  // ---- show the events first that turn visitors into bookings
  const strong = f.events.filter((e) => !e.own && e.left > 0 && e.visitors >= 20 && days(f.today, e.day) >= 0 && days(f.today, e.day) <= 14).map((e) => ({ e, r: (e.form + 2 * e.paid) / (e.visitors + 20) })).filter((x) => x.r > 0.03).sort((a, b) => b.r - a.r).slice(0, 4).map((x) => x.e);
  if (strong.length && strong.map((e) => e.slug).sort().join() !== [...f.front].sort().join()) out.push({ key: "front", kind: "Improve the website", level: 3, title: `Show ${strong.length === 1 ? "this event" : `these ${strong.length} events`} first: ${strong.map((e) => e.title).join(", ").slice(0, 160)}`, why: `Of 100 visitors more people start a booking here than on other events. More people see them now.`, tab: "events", act: { do: "front", slugs: strong.map((e) => e.slug) }, power: "front", base: { form: f.visitors.form, week: f.visitors.week }, days: 4, rest: 2 });

  // ---- organisers
  for (const e of f.orgEvents.filter((x) => x.cap >= 10 && x.daysLeft >= 1 && x.daysLeft <= 10 && x.sold < x.cap * 0.4 && x.sold + (x.lately / 7) * x.daysLeft < x.cap * 0.6).sort((a, b) => a.daysLeft - b.daysLeft).slice(0, 5))
    out.push({ key: `tell:${e.id}`, kind: "Help an organiser sell", level: 2, title: `Wake up ${e.orgName}: ${e.title}`, why: `${plural(e.daysLeft, "day")} left and ${e.sold} of ${e.cap} tickets sold. In the last 7 days: ${e.lately}.`, tab: "organisers", act: { do: "tell", org: e.org, event: e.id, text: `📈 ${e.title}: ${e.sold} of ${e.cap} tickets are sold and ${plural(e.daysLeft, "day")} ${e.daysLeft === 1 ? "is" : "are"} left.\n\nWhat works best now: send your event link to your own WhatsApp groups today, and post a story in the evening. Your full plan is in your account under Intelligence.` }, power: "tell", base: { sold: e.sold }, days: 3, rest: 3 });
  const NEXT: Record<number, string> = { 2: "Add your first event. It takes 3 minutes.", 3: "Send your details once, then your event can go on sale.", 4: "Your details are with our team.", 5: "You are approved. Publish your event and start selling." };
  for (const l of f.leads.filter((x) => [2, 3, 5].includes(x.step) && x.idle >= 2 && x.idle <= 30).slice(0, 10))
    if (past.filter((x) => x.key === `lead:${l.org}:${l.step}`).length < 2) out.push({ key: `lead:${l.org}:${l.step}`, kind: "Bring an organiser on board", level: 2, title: `Remind ${l.brand} of the next step`, why: `They stopped ${plural(l.idle, "day")} ago. Next step: ${NEXT[l.step]}`, tab: "organisers", act: { do: "tell", org: l.org, text: `👋 ${l.brand}, you are one step away on NIGHTLIFEZ.\n\n${NEXT[l.step]}\n\nQuestions? Just answer here.` }, power: "tell", base: { step: l.step }, days: 5, rest: 7 });
  if (f.calls) out.push({ key: "calls", kind: "Bring an organiser on board", level: 2, title: `Call ${Math.min(5, f.calls)} organisers today`, why: `${plural(f.calls, "organiser")} wrote to us or logged in and nobody has spoken to them. A call brings them on board faster than any message.`, tab: "organisers", rest: 1 });

  // ---- is everything in control?
  const v = f.visitors; if (v.usual >= 30 && v.yesterday < v.usual * 0.55) out.push({ key: "visitors", kind: "Warning", level: 1, title: "Far fewer visitors than usual", why: `Yesterday ${num(v.yesterday)}, usually ${num(v.usual)} a day. Look if an ad stopped or was refused.`, tab: "ads", rest: 1 });
  if (v.filled >= 8 && v.paid === 0) out.push({ key: "payment", kind: "Warning", level: 1, title: "People book but nobody pays", why: `${num(v.filled)} people filled the form in 7 days and none paid. Please make one booking yourself and see where it stops.`, tab: "behaviour", rest: 2 });
  if (f.waiting.reports) out.push({ key: "reports", kind: "Warning", level: 1, title: `Answer ${plural(f.waiting.reports, "urgent report")}`, why: "Somebody could not pay, could not enter, or listed something forbidden.", tab: "reports", rest: 1 });
  if (f.waiting.payouts) out.push({ key: "payouts", kind: "Organiser money", level: 1, title: `Pay ${plural(f.waiting.payouts, "organiser")}`, why: "They asked for their ticket money. Paying fast is why organisers stay.", tab: "money", rest: 1 });
  if (f.waiting.papers) out.push({ key: "papers", kind: "Bring an organiser on board", level: 2, title: `Check the papers of ${plural(f.waiting.papers, "organiser")}`, why: "They cannot sell before you approve them.", tab: "organisers", rest: 1 });
  if (f.waiting.ads) out.push({ key: "held-ads", kind: "Organiser money", level: 2, title: `Say yes or no to ${plural(f.waiting.ads, "paid ad")}`, why: "The organiser has paid and waits.", tab: "ads", rest: 1 });

  // ---- money
  const p = f.four; if (p.ads && p.ads > 1000 && p.revenue && p.ads > p.revenue * 0.5) out.push({ key: "cut-ads", kind: "Save money", level: 1, title: "Ads eat too much of your income", why: `${rs(p.ads)} for ads and ${rs(p.revenue)} income in ${p.days} days: ${r0((p.ads / p.revenue) * 100)} of every ₹100. A healthy share is below 30.`, tab: "ads", rest: 7 });
  const big = f.costs.filter((c) => c.monthly).sort((a, b) => b.amount - a.amount)[0]; if (big && p.revenue && big.amount > p.revenue * 0.2) out.push({ key: `cost:${big.what}`, kind: "Save money", level: 2, title: `Look at your biggest fixed cost: ${big.what}`, why: `${rs(big.amount)} every month is ${r0((big.amount / p.revenue) * 100)} of every ₹100 you earn. Ask for a better price or pay by event.`, tab: "results", rest: 21 });
  if (p.profit !== null && p.profit < 0) out.push({ key: "loss", kind: "Save money", level: 1, title: `You lose money now: ${rs(-p.profit)} in ${p.days} days`, why: `Income ${rs(p.revenue)}, partners ${rs(p.partners ?? 0)}, ads ${rs(p.ads ?? 0)}, other costs ${rs(p.costs)}. ${(p.ads ?? 0) >= p.costs ? "Ads are the biggest part to cut." : "The other costs are the biggest part to cut."}`, tab: "results", rest: 7 });
  if (f.goal && f.goal.onTrack === false && f.goal.daysLeft) out.push({ key: "goal", kind: "Reach the goal", level: 2, title: `Sell ${rs(f.goal.needPerDay)} a day to reach your goal`, why: `Now you make ${rs(f.goal.nowPerDay)} a day.${f.goal.passes ? ` That means about ${plural(f.goal.passes, "booking")} a week` : ""}${f.goal.visitors ? ` from ${num(f.goal.visitors)} visitors a day` : ""}. More visitors, a higher price or more finished bookings: each of them works.`, tab: "intel", rest: 7 });

  // ---- what to put on sale next
  const g = f.gaps[0]; if (g) out.push({ key: `make:${g.cat}:${g.city}`, kind: "Next event", level: 2, title: `Put ${cat(g.cat)} in ${town(g.city)} on a ${g.weekday} on sale`, why: `${num(g.each)} people look at each of these events, usually it is ${num(g.usual)}. There ${g.events === 1 ? "is only 1" : `are only ${g.events}`}. The usual price is ${rs(g.price)}.`, tab: "events", rest: 7 });

  // ---- what only the owner knows
  if (plan.keep === null && f.four.own) out.push({ key: "ask-keep", kind: "Tell me", level: 1, title: "What do you keep from one of your own passes?", why: "Without it nobody can say if you make a profit, and I ask you before every ad. Type it under Settings.", tab: "intel:auto", rest: 3 });
  if (!plan.gst) out.push({ key: "ask-gst", kind: "Tell me", level: 2, title: "Are you registered for GST?", why: `Then I remind you of every tax day.${f.gst > 0 ? ` ${rs(f.gst)} GST is inside your fees now.` : ""} You sell tickets for other organisers: ask your tax adviser about GSTR-8 and the 0.1% tax for online sellers.`, tab: "intel:auto", rest: 3 });
  if (!plan.goal) out.push({ key: "ask-goal", kind: "Tell me", level: 3, title: "Set your goal", why: "Then you see every day how much you must sell, and if you are on the way.", tab: "intel:auto", rest: 7 });
  if (!f.costs.some((c) => c.kind === "Server")) out.push({ key: "ask-costs", kind: "Tell me", level: 3, title: "Add your fixed costs", why: `${f.cloudUsd ? `Cloudflare alone costs $${f.cloudUsd} a month. ` : ""}Servers, people and tools are not in your costs yet, so the profit looks too good. Add them under Results.`, tab: "results", rest: 14 });
  taxDrafts(out, plan, true, f.today); return sorted(out, past, now);
}
const days = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5), num = (n: number) => r0(n).toLocaleString("en-IN");
function taxDrafts(out: Draft[], plan: Plan, platform: boolean, today: string): void { for (const d of soon(plan, platform, today)) { const n = days(today, d.day); out.push({ key: `tax:${d.name}:${d.day}`, kind: "Tax day", level: n <= 3 ? 1 : 2, title: `${d.name} ${n ? `in ${plural(n, "day")}` : "today"}`, why: `${d.what}. Last day: ${d.day.slice(8)}/${d.day.slice(5, 7)}.`, tab: "intel:tax", rest: 400 }); } }
export const soon = (plan: Plan, platform: boolean, today: string, n = 7): Due[] => dues({ gst: plan.gst, tds: plan.tds, company: plan.company, platform }, today, n);
/** Drops what was done or refused a short time ago. What waits stays and is only refreshed. */
function sorted(l: Draft[], past: Move[], now: number): Draft[] { return l.filter((d) => !past.some((p) => p.key === d.key && p.state !== "WAITS" && p.state !== "SOLVED" && now - p.at < (d.rest ?? 3) * 864e5)).sort((a, b) => a.level - b.level); }

// ---------- the organiser's own brain ----------
export interface OrgFacts { today: string; org: string; month: { sales: number; costs: number; ads: number; profit: number; refunds: number }; quarter: { sales: number; costs: number; ads: number; profit: number }; forecast: { id: string; title: string; sold: number; cap: number; daysLeft: number; perDay: number; expected: number; early: boolean; price: number }[]; ads: { id: string; event: string; spend: number; budget: number; tickets: number; sales: number; clicks: number; running: boolean }[]; canAsk: number; costsTyped: number; past: { name: string; profit: number; sales: number; costs: number; tickets: number; day: string }[]; approved: boolean; gaps: Gap[]; repeat: { buyers: number; back: number }; best: { weekday: string; hour: string } | null; sure: number; goal: GoalView | null }
export function decideOrg(f: OrgFacts, plan: Plan, past: Move[], now: number): Draft[] {
  const out: Draft[] = [], over = f.ads.filter((a) => a.spend >= 300), spend = over.reduce((a, x) => a + x.spend * 1.18, 0), tickets = over.reduce((a, x) => a + x.tickets, 0), cpt = tickets >= 3 ? spend / tickets : null; let left = Math.min(f.sure, plan.cap - adsOf(past, f.today)); // what it may still spend this month, over all events together
  for (const a of f.ads.filter((x) => x.running && x.spend >= 400 && x.clicks >= 40 && x.tickets === 0)) out.push({ key: `stop:${a.id}`, kind: "Stop an ad", level: 1, title: `Stop your ad for ${a.event}`, why: `${rs(a.spend)} spent, ${plural(a.clicks, "tap")}, no ticket. What is not spent goes back into your next settlement.`, tab: "ads", act: { do: "orgStop", id: a.id }, power: "stop", base: { spend: a.spend, budget: a.budget }, days: 3, rest: 30 });
  for (const e of f.forecast) {
    const full = e.sold / Math.max(1, e.cap), need = Math.ceil(e.cap * 0.8 - e.expected);
    if (full >= 1) out.push({ key: `full:${e.id}`, kind: "Earn more", level: 2, title: `${e.title} is sold out. Add places or a second date`, why: "People still want to come. A second date sells to those who missed it.", tab: "events", rest: 5 });
    else if (full >= 0.75 && e.price) out.push({ key: `price:${e.id}`, kind: "Earn more", level: 2, title: `Raise the price of ${e.title} for the last ${plural(e.cap - e.sold, "place")}`, why: `${r0(full * 100)}% is sold. ${rs(Math.max(20, r0((e.price * 0.15) / 10) * 10))} more for each ticket brings up to ${rs((e.cap - e.sold) * Math.max(20, r0((e.price * 0.15) / 10) * 10))} extra.`, tab: "events", rest: 5 });
    else if (e.daysLeft >= 2 && e.daysLeft <= 14 && need > 0 && !(e.early && e.daysLeft > 10)) {
      const running = f.ads.some((a) => a.running && a.event === e.title), budget = Math.floor(Math.min(plan.cap > 0 ? Math.max(500, Math.min(5000, left)) : 5000, Math.max(500, cpt ? Math.min(need * cpt, need * e.price * 0.3) : 500)) / 100) * 100, n = Math.min(5, e.daysLeft - 1), expect = cpt ? r0((budget / cpt) * e.price - budget) : null, pays = expect === null || expect > 0;
      const may = cpt !== null && plan.cap > 0 && left >= budget; if (!running && e.price && pays && f.approved && budget / n >= 100) { if (may) left -= budget; out.push({ key: `ad:${e.id}`, kind: "Start an ad", level: 1, title: `Run a ${rs(budget)} ad for ${e.title}`, why: `${e.sold} of ${e.cap} sold, ${plural(e.daysLeft, "day")} left. At today's speed it ends near ${e.expected}. ${cpt ? `Your ads need ${rs(cpt)} for one ticket, so this can bring about ${plural(Math.max(1, Math.floor(budget / cpt)), "ticket")}.` : "You have no ad result yet, so nobody can promise what it brings. It starts only if you say yes."}`, tab: "ads", act: { do: "orgAd", eventId: e.id, budget, days: n }, power: may ? "ads" : undefined, cost: budget, expect, base: { sold: e.sold }, days: n + 2, rest: 6 }); }
      else if (e.price >= 100 && e.daysLeft >= 2 && !past.some((q) => q.key === `code:${e.id}` && q.state === "DONE")) { const c = `LAST${e.daysLeft <= 5 ? 15 : 10}`, pc = e.daysLeft <= 5 ? 15 : 10, seats = Math.min(50, Math.max(5, need)); out.push({ key: `code:${e.id}`, kind: "Sell more", level: 1, title: `Make a ${pc}% code for ${e.title}`, why: `${e.sold} of ${e.cap} sold, ${plural(e.daysLeft, "day")} left, about ${e.expected} expected.${pays ? "" : ` An ad would lose money: ${rs(cpt!)} for one ticket.`} The code ${c} works for ${seats} bookings. You keep ${rs(e.price - r0((e.price * pc) / 100))} of ${rs(e.price)}. I make it, you send the link to your groups.`, tab: "events", act: { do: "orgCode", eventId: e.id, code: c, percent: pc, max: seats, until: "" }, base: { sold: e.sold }, days: Math.min(4, e.daysLeft), rest: 6 }); }
      else out.push({ key: `share:${e.id}`, kind: "Sell more", level: 1, title: `Bring ${e.title} back on track today`, why: `${e.sold} of ${e.cap} sold, ${plural(e.daysLeft, "day")} left.${pays ? "" : ` An ad would lose money: ${rs(cpt!)} for one ticket is too much at this price.`} Send the link to your own groups and past guests, and make a group ticket (4 for the price of 3).`, tab: "events", base: { sold: e.sold }, days: 3, rest: 3 });
    }
  }
  if (f.canAsk > 0) out.push({ key: "ask-money", kind: "Your money", level: 2, title: `Request your ${rs(f.canAsk)}`, why: "This ticket money is ready for you. One tap and we send it.", tab: "money", act: { do: "orgMoney" }, rest: 2 });
  const bad = f.past.filter((e) => e.profit < 0).sort((a, b) => a.profit - b.profit)[0], best = f.past.filter((e) => e.profit > 0 && e.tickets >= 5).sort((a, b) => b.profit - a.profit)[0];
  if (bad) out.push({ key: `lost:${bad.name}:${bad.day}`, kind: "Save money", level: 2, title: `${bad.name} lost ${rs(-bad.profit)}`, why: `Sales ${rs(bad.sales)}, costs ${rs(bad.costs)}. Before you repeat it: fix the place's price as a share of sales, or start with a higher ticket.`, tab: "money", rest: 30 });
  if (best && !f.forecast.some((e) => e.title === best.name)) out.push({ key: `again:${best.name}`, kind: "Next event", level: 2, title: `Do ${best.name} again`, why: `It was your best event: ${rs(best.profit)} profit with ${plural(best.tickets, "ticket")}. It is not on sale now.`, tab: "events", rest: 14 });
  const g = f.gaps[0]; if (g && f.forecast.length < 5) out.push({ key: `make:${g.cat}:${g.city}`, kind: "Next event", level: 3, title: `Try ${cat(g.cat)} in ${town(g.city)} on a ${g.weekday}`, why: `Many people on NIGHTLIFEZ look for it and there ${g.events === 1 ? "is only 1 event" : `are only ${g.events} events`}. The usual price is ${rs(g.price)}.`, tab: "events", rest: 14 });
  if (!f.forecast.length) out.push({ key: "no-event", kind: "Next event", level: 1, title: "Put your next event on sale", why: `You have nothing on sale. Events that open 2 to 3 weeks before sell best.${f.best ? ` Your buyers pay most on ${f.best.weekday}, around ${f.best.hour}.` : ""}`, tab: "events", rest: 5 });
  if (!f.costsTyped && f.quarter.sales) out.push({ key: "ask-costs", kind: "Tell me", level: 2, title: "Type what your events cost", why: "Hall, DJ, staff. Without it your profit looks bigger than it is.", tab: "money", rest: 10 });
  if (f.repeat.buyers >= 20 && f.repeat.back / f.repeat.buyers < 0.1) out.push({ key: "again-buyers", kind: "Sell more", level: 3, title: "Bring old guests back", why: `${f.repeat.back} of ${f.repeat.buyers} buyers came a second time. A code only for past guests is the cheapest sale there is.`, tab: "events", rest: 21 });
  if (f.goal && f.goal.onTrack === false && f.goal.daysLeft) out.push({ key: "goal", kind: "Reach the goal", level: 2, title: `Sell ${rs(f.goal.needPerDay)} a day to reach your goal`, why: `Now it is ${rs(f.goal.nowPerDay)} a day.`, tab: "intel", rest: 7 });
  if (!plan.gst) out.push({ key: "ask-gst", kind: "Tell me", level: 3, title: "Are you registered for GST?", why: "Then I remind you of every tax day.", tab: "intel:auto", rest: 14 });
  if (!plan.goal) out.push({ key: "ask-goal", kind: "Tell me", level: 3, title: "Set your goal", why: "Then you see every day how much you must sell.", tab: "intel:auto", rest: 14 });
  taxDrafts(out, plan, false, f.today); return sorted(out, past, now);
}

// ---------- was it right? ----------
export interface After { /** paid orders a day in the days after */ perDay?: number; sales?: number; paid?: number; spend?: number; sold?: number; step?: number; form?: number; week?: number }
/** Judges an old decision with what really happened. It names its own mistakes. */
export function judge(m: Move, a: After, keep: number): Pick<Move, "verdict" | "result" | "lesson" | "gain"> {
  const b = m.base, n = m.check ? Math.max(1, r0((m.check - m.at) / 864e5)) : 3;
  if (m.kind === "Stop an ad") {
    if (m.act?.do === "orgStop") { const saved = r0(Math.max(0, (b.budget ?? 0) - (b.spend ?? 0))); return { verdict: "RIGHT", gain: saved, result: `${rs(saved)} was not spent.`, lesson: "" }; }
    const was = b.perDay ?? 0, is = a.perDay ?? 0, fell = was >= 0.7 && is < was * 0.6; return fell ? { verdict: "WRONG", gain: null, result: `Sales went from ${was.toFixed(1)} to ${is.toFixed(1)} orders a day after the stop.`, lesson: "This ad helped more than the numbers showed. I wait longer before I stop one." } : { verdict: "RIGHT", gain: null, result: `Sales did not suffer: ${is.toFixed(1)} orders a day, before ${was.toFixed(1)}.`, lesson: "" };
  }
  if (m.kind === "Start an ad") {
    if (m.act?.do === "orgAd") { const more = (a.paid ?? 0), won = r0((a.sales ?? 0) - (a.spend ?? 0)); return { verdict: won >= 0 ? "RIGHT" : "WRONG", gain: won, result: `${plural(more, "ticket")} for ${rs(a.sales ?? 0)}, the ad cost ${rs(a.spend ?? 0)}.`, lesson: won >= 0 ? "" : "This ad did not pay back. The next one is smaller, or there is none." }; }
    const gain = r0((a.sales ?? 0) * keep - (a.spend ?? 0)), said = m.expect === null ? "" : ` I expected ${m.expect >= 0 ? "+" : "−"}${rs(Math.abs(m.expect))}.`;
    return gain >= 0 ? { verdict: "RIGHT", gain, result: `Cost ${rs(a.spend ?? 0)}, sold ${rs(a.sales ?? 0)}, ${rs(gain)} stays.${said}`, lesson: "The next ad for this theme gets 50% more." } : { verdict: "WRONG", gain, result: `Cost ${rs(a.spend ?? 0)}, sold ${rs(a.sales ?? 0)}: ${rs(-gain)} lost.${said}`, lesson: "I leave this theme in this city alone for 3 weeks and make the next test smaller." };
  }
  if (m.kind === "Improve the website") { const was = b.week ? (b.form ?? 0) / b.week : 0, is = a.week ? (a.form ?? 0) / a.week : 0, t = `Of 100 visitors ${(is * 100).toFixed(1)} start a booking, before ${(was * 100).toFixed(1)}.`; return is > was * 1.05 ? { verdict: "RIGHT", gain: null, result: t, lesson: "" } : is < was * 0.8 ? { verdict: "WRONG", gain: null, result: t, lesson: "I put the old order back." } : { verdict: "NO EFFECT", gain: null, result: t, lesson: "" }; }
  if (m.act?.do === "orgCode") { const n2 = a.paid ?? 0; return { verdict: n2 ? "RIGHT" : "NO EFFECT", gain: a.sales ?? 0, result: n2 ? `${plural(n2, "ticket")} sold with the code, ${rs(a.sales ?? 0)} for you.` : "Nobody used the code.", lesson: n2 ? "" : "A code alone did not help. Next time I suggest something else." }; }
  if (b.sold !== undefined) { const more = Math.max(0, (a.sold ?? b.sold) - b.sold); return { verdict: more ? "RIGHT" : "NO EFFECT", gain: null, result: more ? `${plural(more, "ticket")} sold in ${n} days after it.` : "No ticket was sold after it.", lesson: more ? "" : "Words alone did not help. Next time I suggest something else." }; }
  if (b.step !== undefined) { const on = (a.step ?? b.step) > b.step; return { verdict: on ? "RIGHT" : "NO EFFECT", gain: null, result: on ? "The organiser took the next step." : "The organiser did not move.", lesson: on ? "" : "Please call this one." }; }
  return { verdict: "", gain: null, result: "", lesson: "" };
}
