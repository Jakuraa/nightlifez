import { getCounter, getOwnerNotes, getShopBridge, type AnyOrder, type Counter, type ShopItem, type Visit } from "../marketplace/bridge.ts";
import { sourceName, cleanSource } from "./ads.ts";
import { behaviour, type Behaviour } from "./behaviour.ts";
import { journey, type Journey } from "./journey.ts";
import { channelOf, daysOf, type Dim, DIMS, type Filter, phoneParts, type Period } from "./dims.ts";

export { asPeriod, type Period } from "./dims.ts";
const ist = (t: number) => new Date(t + 330 * 6e4).toISOString();
const CAT: Record<string, string> = { meet: "Meetups", club: "Club nights", party: "Parties", trips: "Trips", games: "Games", music: "Live music", comedy: "Comedy", fun: "Workshops", nye: "New Year", other: "Other pages" };
const TOWN = (slug: string, it?: ShopItem) => it?.city ?? it?.town ?? (/-(chennai|hyderabad|coimbatore|kochi)$/.exec(slug)?.[1]?.replace(/^./, (c) => c.toUpperCase()) ?? "Bengaluru");
const title = (s: string) => s.replace(/-/g, " ").replace(/^./, (c) => c.toUpperCase());

export interface Steps { visitors: number; event: number; form: number; typed: number; filled: number; chat: number; paid: number; sales: number }
export type By = "ad" | "show" | "adcity" | "city" | "phone" | "hour" | "kind";
export type Group = Steps & { name: string; seconds: number | null; quick: number | null; /** the same group in the time before */ was?: { visitors: number; form: number; paid: number; sales: number } | null };
/** Two questions at once: rows and columns, for every number. */
export interface Pivot { x: Dim; y: Dim; cols: string[]; rows: { name: string; cells: { visitors: number; form: number; paid: number; sales: number }[] }[] }
export interface Buying { orders: number; tickets: number; sales: number; was: { orders: number; tickets: number; sales: number } | null; buyers: number; again: number; /** minutes from the first page to the payment */ wait: { name: string; people: number }[]; items: { name: string; event: string; tickets: number; sales: number }[]; spend: { name: string; people: number }[]; open: { orders: number; sales: number } }
export interface Engage { engaged: number; pages: number; seconds: number | null; bounced: number; was: { engaged: number; pages: number; seconds: number | null; bounced: number } | null }
export interface EventRow { slug: string; name: string; category: string; categoryName: string; city: string; organiser: string; views: number; visitors: number; form: number; filled: number; paid: number; sales: number; live: boolean }
export interface VisitorRow { day: string; id: string; seconds: number | null; at: string; from: string; city: string; phone: string; pages: number; page: string; step: string; name: string }
export interface Insights {
  updated: string; period: Period; /** one day: shown by hour */ short: boolean; online: number; views: number; steps: Steps;
  timeline: { label: string; visitors: number; booked: number; paid: number; views: number; sales: number; /** visitors at the same moment of the time before */ was: number | null }[];
  ads: (Steps & { name: string })[]; events: EventRow[]; categories: { id: string; name: string; events: number; views: number; visitors: number; form: number; paid: number; sales: number }[];
  cities: { name: string; visitors: number }[]; phones: { name: string; visitors: number }[]; visitors: VisitorRow[]; notes: { at: string; text: string }[]; liveEvents: number;
  /** same length of time before, for the arrows. Today is compared with yesterday up to the same hour. */
  before: { steps: Steps; views: number; label: string } | null;
  /** the step where most people stop */
  loss: { from: keyof Steps; to: keyof Steps; lost: number; share: number } | null;
  quality: { measured: number; seconds: number | null; quick: number; onePage: number; deep: number; returning: number };
  groups: Record<By, Group[]>; audience: { group: string; filled: number; chat: number; paid: number; sales: number }[]; formStops: { name: string; people: number }[];
  behaviour: Behaviour;
  /** every way to cut the visitors, and what can be chosen in the filters (from all visitors of this time) */
  dims: Record<Dim, Group[]>; options: Record<Dim, string[]>; filter: Filter;
  /** the last 30 minutes, oldest first: people by the minute of their last step */
  live: { minutes: number[]; pages: { name: string; people: number }[]; cities: { name: string; people: number }[]; phones: { name: string; people: number }[] } | null;
  /** of the people who came for the first time on a day: how many came again 1, 2, … days later */
  /** what people did, like the events of Google Analytics */
  actions: { name: string; people: number; was: number | null }[]; engage: Engage; buying: Buying; pivot: Pivot | null;
  /** channel -> first page -> how far they came */
  flow: { from: string; page: string; end: string; people: number }[];
  /** every way through the site, page by page */
  journey: Journey;
  cohort: { day: string; size: number; back: (number | null)[] }[];
}
interface Row extends Visit { os: AnyOrder[]; slugs: string[]; step: Steps }

const plus = (l: Row[]): Steps => l.reduce<Steps>((a, r) => ({ visitors: a.visitors + 1, event: a.event + r.step.event, form: a.form + r.step.form, typed: a.typed + r.step.typed, filled: a.filled + r.step.filled, chat: a.chat + r.step.chat, paid: a.paid + r.step.paid, sales: a.sales + r.step.sales }), { visitors: 0, event: 0, form: 0, typed: 0, filled: 0, chat: 0, paid: 0, sales: 0 });
const count = (l: string[]) => Object.entries(l.reduce<Record<string, number>>((a, k) => ({ ...a, [k]: (a[k] ?? 0) + 1 }), {})).sort((a, b) => b[1] - a[1]).map(([name, visitors]) => ({ name, visitors }));
const mid = (l: number[]) => (l.length ? [...l].sort((a, b) => a - b)[Math.floor(l.length / 2)]! : null);
const LINE: (keyof Steps)[] = ["visitors", "event", "form", "typed", "filled", "chat", "paid"];
const STOP: Record<string, string> = { name: "Name missing", age: "Age missing", under21: "Under 21", number: "WhatsApp number missing or wrong", gender: "Gender missing", shop: "Night closed, sold out or price changed" };
const ageGroup = (a?: number | null) => (!a ? "age unknown" : a < 26 ? "21 to 25" : a < 31 ? "26 to 30" : a < 36 ? "31 to 35" : a < 41 ? "36 to 40" : "41 and above");
/** The day counters, by plain date (they are stored as "h:2026-12-26"). */
async function hitsByDay(web: Counter | null): Promise<Record<string, Record<string, number>>> { return Object.fromEntries(Object.entries((await web?.hits()) ?? {}).map(([k, v]) => [k.replace(/^h:/, ""), v])); }
const slugOf = (p: string) => /^\/events\/([a-z0-9-]+)$/.exec(p)?.[1] ?? null;

/** All numbers of the super admin page, from the visitor counter and the one order list. Test orders never count. */
export interface Scope { oid: string; slugs: Set<string>; /** the organiser's own tracking links: code -> name */ links: Record<string, string> }
/** With a scope, an organiser sees only visitors and orders of his own events, his own ticket money, and no names. */
export async function getInsights(period: Period, host: string | null, now = Date.now(), scope: Scope | null = null, filter: Filter = {}, cross: [Dim, Dim] | null = null): Promise<Insights> {
  const days = daysOf(period, now), web = getCounter(host), shop = getShopBridge();
  // the time before, for the arrows. Not for long times: it would double what is read
  const back = days.length > 31 ? [] : days.map((d) => new Date(Date.parse(`${d}T00:00:00Z`) - days.length * 864e5).toISOString().slice(0, 10));
  let [visits, old, hits, list, allOrders, notes] = await Promise.all([web?.visits(days) ?? [], back.length ? web?.visits(back) ?? [] : [], hitsByDay(web), shop?.list() ?? [], shop?.orders() ?? [], scope ? [] : getOwnerNotes()]);
  if (scope) {
    allOrders = allOrders.filter((o) => o.oid === scope.oid && !o.kind).map((o) => ({ ...o, total: o.tickets ?? o.total, buyer: "" }));
    const codes = new Set(allOrders.map((o) => o.code)), mine = (p: string) => { const s = slugOf(p); return s ? scope.slugs.has(s) : false; };
    const cut = (l: Visit[]) => l.filter((v) => v.p.some(mine) || (v.fp && mine(v.fp)) || v.o?.some((c) => codes.has(c))).map((v) => { const { f, fp, o, er, fl, ty, ...rest } = v, own = Boolean(fp && mine(fp)), os = o?.filter((c) => codes.has(c)); return { ...rest, p: v.p.filter((p) => !p.startsWith("/events/") || mine(p)), ...(own ? { f, fp, er, fl, ty } : {}), ...(os?.length ? { o: os } : {}) } as Visit; });
    visits = cut(visits); old = cut(old); list = list.filter((x) => scope.slugs.has(x.slug));
    const keep = (k: string) => { const s = /^p:(.+)$/.exec(k)?.[1] ?? /^tap:\/events\/([a-z0-9-]+)\|/.exec(k)?.[1] ?? /^n:([a-z0-9-]+)\|/.exec(k)?.[1]; return Boolean(s && scope.slugs.has(s)); };
    hits = Object.fromEntries(Object.entries(hits).map(([d, h]) => [d, Object.fromEntries(Object.entries(h).filter(([k]) => keep(k)))]));
    notes = [];
  }
  const nameOf = (raw: string | undefined | null) => { const c = cleanSource(raw), n = sourceName(c); return !scope ? n : scope.links[c] ?? (n.includes(" · ") ? "NIGHTLIFEZ ad" : /^l[0-9a-f]{10}$/.test(c) ? "Another link" : n); };
  const items = new Map(list.map((x) => [x.slug, x])), orders = allOrders.filter((o) => !o.test && !o.kind), byCode = new Map(orders.map((o) => [o.code, o]));
  const toRow = (v: Visit): Row => {
    const os = (v.o ?? []).map((c) => byCode.get(c)).filter((o): o is AnyOrder => Boolean(o)), paid = os.filter((o) => o.status === "paid");
    const slugs = [...new Set([...v.p.map(slugOf), v.fp ? slugOf(v.fp) : null, ...os.map((o) => o.slug)].filter((s): s is string => Boolean(s)))];
    return { ...v, os, slugs, step: { visitors: 1, event: slugs.length ? 1 : 0, form: v.f || v.o ? 1 : 0, typed: v.ty || v.o ? 1 : 0, filled: v.o ? 1 : 0, chat: os.some((o) => o.wa) ? 1 : 0, paid: paid.length ? 1 : 0, sales: paid.reduce((a, o) => a + o.total, 0) } };
  };
  const WEEK = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"], hh = (h: number) => `${h % 12 || 12} ${h < 12 ? "AM" : "PM"}`;
  const catOf = (s: string) => { const id = items.get(s)?.cat ?? allOrders.find((o) => o.slug === s)?.cat ?? (/speed|mingle|secret-relation|flirt/.test(s) ? "meet" : "other"); return CAT[id] ?? title(id); };
  const nameOfEvent = (s: string) => items.get(s)?.name ?? allOrders.find((o) => o.slug === s)?.name ?? title(s), pageName = (p?: string) => { const s = p ? slugOf(p) : null; return !p ? "Not known" : s ? nameOfEvent(s) : p === "/" ? "Home" : p === "/events" ? "All events" : /^\/c\/([a-z-]+)/.exec(p) ? `${title(/^\/c\/([a-z-]+)/.exec(p)![1]!)} page` : /^\/o\//.test(p) ? "Organiser page" : title(p.replace(/^\//, "").replace(/\//g, " ")); };
  /** One visitor has one city and one phone, but may look at several events. */
  const cut: Record<Dim, (r: Row) => string[]> = {
    channel: (r) => [channelOf(r.s)], source: (r) => [nameOf(r.s)], city: (r) => [r.ct || "Unknown"], device: (r) => [phoneParts(r.dv ?? "").device], os: (r) => [phoneParts(r.dv ?? "").os], browser: (r) => [phoneParts(r.dv ?? "").browser], net: (r) => [r.net ? r.net.toUpperCase() : "Not known"],
    landing: (r) => [pageName(r.p[0])], who: (r) => [r.r ? "Came back" : "New"], weekday: (r) => [WEEK[(new Date(r.t + 330 * 6e4).getUTCDay() + 6) % 7]!], hour: (r) => [hh(Number(ist(r.t).slice(11, 13)))],
    event: (r) => [...new Set(r.slugs.map(nameOfEvent))], category: (r) => [...new Set(r.slugs.map(catOf))], organiser: (r) => [...new Set(r.slugs.map((s) => items.get(s)?.org ?? "NIGHTLIFEZ"))]
  };
  const on = DIMS.filter((d) => filter[d]), pass = (r: Row) => on.every((d) => cut[d](r).includes(filter[d]!));
  const everybody = visits.map(toRow).sort((a, b) => b.l - a.l), rows = on.length ? everybody.filter(pass) : everybody, inRows = new Set(rows.flatMap((r) => r.os.map((o) => o.code)));
  // an order belongs to the filter by its own event, or by its visitor
  const eventOnly = on.every((d) => d === "event" || d === "category" || d === "organiser"), fits = (o: AnyOrder) => !on.length || (eventOnly ? on.every((d) => (d === "event" ? nameOfEvent(o.slug) : d === "category" ? catOf(o.slug) : items.get(o.slug)?.org ?? "NIGHTLIFEZ") === filter[d]) : inRows.has(o.code));

  const views: Record<string, number> = {}; let all = 0;
  if (!on.length) for (const d of days) for (const [k, n] of Object.entries(hits[d] ?? {})) { if (scope ? k.startsWith("p:") : k === "view") all += n; if (k.startsWith("p:")) views[k.slice(2)] = (views[k.slice(2)] ?? 0) + n; }
  // An event sold in this period counts even if the buyer came straight from WhatsApp.
  const sold = orders.filter((o) => fits(o) && o.status === "paid" && days.includes(ist(o.paidAt ?? o.at).slice(0, 10)));
  const slugs = new Set([...list.filter((x) => !x.test && !on.length).map((x) => x.slug), ...Object.keys(views), ...rows.flatMap((r) => r.slugs), ...sold.map((o) => o.slug)].filter(Boolean));
  const events: EventRow[] = [...slugs].map((slug) => {
    const it = items.get(slug), mine = rows.filter((r) => r.slugs.includes(slug)), paid = sold.filter((o) => o.slug === slug), cat = it?.cat ?? orders.find((o) => o.slug === slug)?.cat ?? (/speed|mingle|secret-relation|flirt/.test(slug) ? "meet" : "other");
    return {
      slug, name: it?.name ?? orders.find((o) => o.slug === slug)?.name ?? title(slug), category: cat, categoryName: CAT[cat] ?? title(cat), city: TOWN(slug, it), organiser: it?.org ?? "NIGHTLIFEZ", views: Math.max(views[slug] ?? 0, mine.length), visitors: mine.length,
      form: mine.filter((r) => r.fp === `/events/${slug}` || r.os.some((o) => o.slug === slug)).length, filled: mine.filter((r) => r.os.some((o) => o.slug === slug)).length, paid: paid.reduce((a, o) => a + o.qty, 0), sales: paid.reduce((a, o) => a + o.total, 0), live: Boolean(it)
    };
  }).sort((a, b) => b.paid - a.paid || b.views - a.views || a.name.localeCompare(b.name));
  const categories = [...new Set(events.map((e) => e.category))].map((id) => {
    const l = events.filter((e) => e.category === id), s = new Set(l.map((e) => e.slug)), sum = (k: "views" | "paid" | "sales") => l.reduce((a, e) => a + e[k], 0);
    return { id, name: CAT[id] ?? title(id), events: l.filter((e) => e.live).length, views: sum("views"), visitors: rows.filter((r) => r.slugs.some((x) => s.has(x))).length, form: rows.filter((r) => r.step.form && [r.fp ? slugOf(r.fp) : null, ...r.os.map((o) => o.slug)].some((x) => x && s.has(x))).length, paid: sum("paid"), sales: sum("sales") };
  }).sort((a, b) => b.views - a.views);

  const short = days.length === 1, bucket = (t: number) => (short ? ist(t).slice(11, 13) : ist(t).slice(0, 10));
  const labels = short ? [...Array(24).keys()].map((h) => String(h).padStart(2, "0")).filter((h) => period !== "today" || h <= ist(now).slice(11, 13)) : [...days].reverse();
  const steps = plus(rows); steps.sales = Math.max(steps.sales, 0);
  const oldRows = old.map(toRow).filter((r) => !on.length || pass(r)).filter((r) => period !== "today" || r.t <= now - 864e5);
  const before = back.length ? { steps: plus(oldRows), views: oldRows.reduce((a, r) => a + r.n, 0), label: period === "today" ? "yesterday at this time" : days.length === 1 ? "the day before" : `the ${days.length} days before` } : null;
  const losses = LINE.slice(1).map((to, i) => { const from = LINE[i]!, lost = steps[from] - steps[to]; return { from, to, lost, share: steps[from] ? lost / steps[from] : 0 }; });
  const loss = steps.visitors < 20 ? null : losses.sort((a, b) => b.lost - a.lost)[0]!;
  const timed = (l: Row[]) => l.filter((r) => r.m), quickOf = (l: Row[]) => timed(l).filter((r) => (r.a ?? 0) < 10).length, T = timed(rows);
  const quality = { measured: T.length, seconds: mid(T.map((r) => r.a ?? 0)), quick: quickOf(rows), onePage: T.filter((r) => r.n < 2).length, deep: T.filter((r) => (r.sc ?? 0) >= 75).length, returning: T.filter((r) => r.r).length };
  const by = (f: (r: Row) => string): Group[] => { const m = new Map<string, Row[]>(); for (const r of rows) { const k = f(r); m.set(k, [...(m.get(k) ?? []), r]); } return [...m].map(([name, l]) => ({ name, ...plus(l), seconds: mid(timed(l).map((r) => r.a ?? 0)), quick: timed(l).length ? quickOf(l) / timed(l).length : null })).sort((a, b) => b.visitors - a.visitors); };
  const adPart = (r: Row, i: number) => { const n = nameOf(r.s).split(" · "); return n[1] ? n[i]! : "Not from an ad"; }, hourOf = (t: number) => Number(ist(t).slice(11, 13));
  const hourName = (h: number) => `${h % 12 || 12} ${h < 12 ? "AM" : "PM"}`;
  const groups: Record<By, Group[]> = { ad: by((r) => nameOf(r.s)), show: by((r) => adPart(r, 1)), adcity: by((r) => adPart(r, 0)), city: by((r) => r.ct || "Unknown").slice(0, 25), phone: by((r) => r.dv || "Unknown"), kind: by((r) => (r.r ? "Came back" : "First day")),
    hour: [...Array(24).keys()].flatMap((h) => { const l = rows.filter((r) => hourOf(r.t) === h); return l.length ? [{ name: hourName(h), ...plus(l), seconds: mid(timed(l).map((r) => r.a ?? 0)), quick: timed(l).length ? quickOf(l) / timed(l).length : null }] : []; }) };
  // Everyone who filled the form in this period, also from WhatsApp links. Age and gender are what they typed.
  const asked = orders.filter((o) => fits(o) && days.includes(ist(o.at).slice(0, 10))), sex: Record<string, string> = { Man: "Men", Woman: "Women", Other: "Other" }, people = new Map<string, AnyOrder[]>();
  for (const o of asked) { const k = `${sex[o.gender ?? ""] ?? "Not given"}, ${ageGroup(o.age)}`; people.set(k, [...(people.get(k) ?? []), o]); }
  const uniq = (l: AnyOrder[]) => new Set(l.map((o) => o.wa ?? `${o.buyer}|${o.age}`)).size;
  const audience = [...people].map(([group, l]) => { const p = l.filter((o) => o.status === "paid"); return { group, filled: uniq(l), chat: uniq(l.filter((o) => o.wa)), paid: uniq(p), sales: p.reduce((a, o) => a + o.total, 0) }; }).sort((a, b) => b.paid - a.paid || b.filled - a.filled);
  const share = (l: Row[]): Omit<Group, "name"> => ({ ...plus(l), seconds: mid(timed(l).map((r) => r.a ?? 0)), quick: timed(l).length ? quickOf(l) / timed(l).length : null });
  const dimGroups = (d: Dim): Group[] => { const m = new Map<string, Row[]>(); for (const r of rows) for (const k of cut[d](r)) { const l = m.get(k); if (l) l.push(r); else m.set(k, [r]); } const w = new Map<string, Row[]>(); if (back.length) for (const r of oldRows) for (const k of cut[d](r)) { const l = w.get(k); if (l) l.push(r); else w.set(k, [r]); } const g = [...m].map(([name, l]) => ({ name, ...share(l), was: back.length ? (({ visitors, form, paid, sales }) => ({ visitors, form, paid, sales }))(plus(w.get(name) ?? [])) : null })); if (d === "hour") return [...Array(24).keys()].map(hh).flatMap((h) => g.find((x) => x.name === h) ?? []); if (d === "weekday") return WEEK.flatMap((w) => g.find((x) => x.name === w) ?? []); return g.sort((a, b) => b.visitors - a.visitors).slice(0, 60); };
  const engageOf = (l: Row[]): Omit<Engage, "was"> => { const t = timed(l), n = l.length || 1; return { engaged: t.filter((r) => (r.a ?? 0) >= 10 || r.n > 1 || r.step.form).length / Math.max(1, t.length), pages: l.reduce((a, r) => a + r.n, 0) / n, seconds: mid(t.map((r) => r.a ?? 0)), bounced: t.filter((r) => (r.a ?? 0) < 10 && r.n < 2 && !r.step.form).length / Math.max(1, t.length) }; };
  const DID: [string, (r: Row) => boolean][] = [["Opened a page", () => true], ["Opened an event", (r) => r.step.event > 0], ["Stayed 10 seconds or more", (r) => Boolean(r.m) && (r.a ?? 0) >= 10], ["Read to the bottom", (r) => (r.sc ?? 0) >= 75], ["Opened a second page", (r) => r.n > 1], ["Tapped Book", (r) => r.step.form > 0], ["Typed in the form", (r) => r.step.typed > 0], ["Saw a message in the form", (r) => Boolean(r.er)], ["Sent the form", (r) => r.step.filled > 0], ["Reached WhatsApp", (r) => r.step.chat > 0], ["Paid", (r) => r.step.paid > 0], ["Came back another day", (r) => Boolean(r.r)]];
  const oldDays = new Set(back), soldBefore = orders.filter((o) => (!on.length || eventOnly) && fits(o) && o.status === "paid" && oldDays.has(ist(o.paidAt ?? o.at).slice(0, 10)) && (period !== "today" || (o.paidAt ?? o.at) <= now - 864e5));
  const bins = (l: number[], b: [string, number][]) => b.map(([name, to], i) => ({ name, people: l.filter((v) => v < to && v >= (b[i - 1]?.[1] ?? -Infinity)).length }));
  const buying = (): Buying => {
    const sum = (l: AnyOrder[]) => ({ orders: l.length, tickets: l.reduce((a, o) => a + o.qty, 0), sales: l.reduce((a, o) => a + o.total, 0) }), key = (o: AnyOrder) => o.wa ?? `${o.buyer}|${o.age}`, all2 = orders.filter((o) => o.status === "paid"), many = new Map<string, number>(); for (const o of all2) many.set(key(o), (many.get(key(o)) ?? 0) + 1);
    const who = new Set(sold.map(key)), items2 = new Map<string, { name: string; event: string; tickets: number; sales: number }>(); for (const o of sold) { const k = `${o.slug}|${o.tn ?? ""}`, x = items2.get(k) ?? { name: o.tn || "Entry pass", event: nameOfEvent(o.slug), tickets: 0, sales: 0 }; x.tickets += o.qty; x.sales += o.total; items2.set(k, x); }
    const waits = rows.flatMap((r) => { const p = r.os.filter((o) => o.status === "paid" && o.paidAt).map((o) => o.paidAt!); return p.length ? [Math.max(0, (Math.min(...p) - r.t) / 6e4)] : []; }), open = asked.filter((o) => o.status !== "paid");
    return { ...sum(sold), was: back.length && (!on.length || eventOnly) ? sum(soldBefore) : null, buyers: who.size, again: [...who].filter((k) => (many.get(k) ?? 0) > 1).length, wait: bins(waits, [["Under 5 minutes", 5], ["5 to 15 minutes", 15], ["15 to 60 minutes", 60], ["1 to 24 hours", 1440], ["More than a day", Infinity]]), items: [...items2.values()].sort((a, b) => b.sales - a.sales || b.tickets - a.tickets).slice(0, 40), spend: bins(sold.map((o) => o.total), [["Free", 1], ["Under ₹500", 500], ["₹500 to ₹999", 1000], ["₹1,000 to ₹1,999", 2000], ["₹2,000 to ₹4,999", 5000], ["₹5,000 and more", Infinity]]), open: { orders: open.length, sales: open.reduce((a, o) => a + o.total, 0) } };
  };
  const pivot = (): Pivot | null => {
    if (!cross) return null; const [x, y] = cross, m = new Map<string, Map<string, Steps>>(), across = new Map<string, number>(), down = new Map<string, number>();
    for (const r of rows) for (const a of cut[x](r)) for (const b of cut[y](r)) { const line = m.get(a) ?? new Map<string, Steps>(); m.set(a, line); const c = line.get(b) ?? { visitors: 0, event: 0, form: 0, typed: 0, filled: 0, chat: 0, paid: 0, sales: 0 }; c.visitors++; c.form += r.step.form; c.paid += r.step.paid; c.sales += r.step.sales; line.set(b, c); across.set(b, (across.get(b) ?? 0) + 1); down.set(a, (down.get(a) ?? 0) + 1); }
    const order = (d: Dim, n: Map<string, number>, most: number) => { const fixed = d === "hour" ? [...Array(24).keys()].map(hh) : d === "weekday" ? WEEK : null; return fixed ? fixed.filter((k) => n.has(k)) : [...n].sort((a, b) => b[1] - a[1]).slice(0, most).map(([k]) => k); }, cols = order(y, across, 12);
    return { x, y, cols, rows: order(x, down, 25).map((name) => ({ name, cells: cols.map((c) => { const s = m.get(name)?.get(c); return { visitors: s?.visitors ?? 0, form: s?.form ?? 0, paid: s?.paid ?? 0, sales: s?.sales ?? 0 }; }) })) };
  };
  const flow = () => { const m = new Map<string, { from: string; page: string; end: string; people: number }>(), few = (f: (r: Row) => string, n: number) => { const top = new Set(count(rows.map(f)).slice(0, n).map((x) => x.name)); return (r: Row) => (top.has(f(r)) ? f(r) : "Others"); }, a = few((r) => cut.channel(r)[0]!, 5), b = few((r) => cut.landing(r)[0]!, 6); for (const r of rows) { const x = { from: a(r), page: b(r), end: r.step.paid ? "Paid" : r.step.chat ? "Reached WhatsApp" : r.step.form ? "Tapped Book" : (r.a ?? 0) >= 10 || r.n > 1 ? "Looked around" : "Left at once" }, k = `${x.from}|${x.page}|${x.end}`, o = m.get(k); if (o) o.people++; else m.set(k, { ...x, people: 1 }); } return [...m.values()].sort((x, y) => y.people - x.people); };
  const liveNow = () => { const l = rows.filter((r) => now - r.l < 30 * 6e4), minutes = Array<number>(30).fill(0), few = (f: (r: Row) => string) => count(l.map(f)).slice(0, 8).map((x) => ({ name: x.name, people: x.visitors })); for (const r of l) minutes[29 - Math.min(29, Math.floor((now - r.l) / 6e4))]! += 1; return { minutes, pages: few((r) => pageName(r.p.at(-1))), cities: few((r) => r.ct || "Unknown"), phones: few((r) => phoneParts(r.dv ?? "").os) }; };
  const cohorts = () => { if (days.length < 3) return []; const order = [...days].reverse(), seen = new Map<string, Set<string>>(); for (const r of rows) { const s = seen.get(r.d); if (s) s.add(r.v); else seen.set(r.d, new Set([r.v])); } return order.slice(-15).map((d) => { const i = order.indexOf(d), who = new Set(rows.filter((r) => r.d === d && !r.r).map((r) => r.v)); return { day: d, size: who.size, back: [1, 2, 3, 4, 5, 6, 7].map((n) => { const x = order[i + n]; return x === undefined ? null : [...who].filter((v) => seen.get(x)?.has(v)).length; }) }; }).filter((x) => x.size); };
  const formStops = count(rows.filter((r) => r.er && !r.o).map((r) => STOP[r.er!] ?? "Other")).map((x) => ({ name: x.name, people: x.visitors }));
  const said = (r: Row) => (r.step.paid ? "Paid" : r.step.chat ? "In WhatsApp, not paid" : r.step.filled ? "Filled the form, did not press Send" : r.step.typed ? "Started the form, did not finish" : r.step.form ? "Opened the form" : r.step.event ? "Looked at an event" : "Only looked");
  return {
    updated: new Date(now).toISOString(), period, short, online: rows.filter((r) => now - r.l < 5 * 6e4).length, views: Math.max(all, rows.reduce((a, r) => a + r.n, 0)), steps,
    timeline: labels.map((k, i) => ({ views: rows.filter((r) => bucket(r.t) === k).reduce((a, r) => a + r.n, 0), sales: sold.filter((o) => bucket(o.paidAt ?? o.at) === k).reduce((a, o) => a + o.total, 0), was: back.length ? oldRows.filter((r) => bucket(r.t) === (short ? k : [...back].reverse()[i])).length : null, label: short ? `${Number(k) % 12 || 12} ${Number(k) < 12 ? "AM" : "PM"}` : new Date(k + "T00:00:00Z").toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" }), visitors: rows.filter((r) => bucket(r.t) === k).length, booked: rows.filter((r) => r.step.form && bucket(r.t) === k).length, paid: sold.filter((o) => bucket(o.paidAt ?? o.at) === k).length })),
    before, loss, behaviour: behaviour(rows, on.length ? [] : days.map((x) => hits[x] ?? {}), (s) => items.get(s)?.name ?? title(s), (s) => items.get(s)?.nights ?? []), quality, groups, audience, formStops, ads: groups.ad, events, categories, cities: count(rows.map((r) => r.ct || "Unknown")).slice(0, 15), phones: count(rows.map((r) => r.dv || "Unknown")),
    dims: Object.fromEntries(DIMS.map((d) => [d, dimGroups(d)])) as Record<Dim, Group[]>, options: Object.fromEntries(DIMS.map((d) => [d, count(everybody.flatMap(cut[d])).slice(0, 60).map((x) => x.name)])) as Record<Dim, string[]>, filter,
    live: days.includes(ist(now).slice(0, 10)) ? liveNow() : null, cohort: cohorts(),
    actions: DID.map(([name, f]) => ({ name, people: rows.filter(f).length, was: back.length ? oldRows.filter(f).length : null })), engage: { ...engageOf(rows), was: back.length && oldRows.length ? engageOf(oldRows) : null }, buying: buying(), pivot: pivot(), flow: flow(), journey: journey(rows.map((r) => ({ ...r, paidN: r.step.paid, sent: r.step.chat > 0 || Boolean(r.w) })), pageName),
    visitors: rows.slice(0, 300).map((r) => { const s = r.slugs.at(-1); return { day: r.d, id: r.v, seconds: r.m ? r.a ?? 0 : null, at: new Date(r.t).toISOString(), from: nameOf(r.s), city: r.ct || "Unknown", phone: r.dv, pages: r.n, page: s ? events.find((e) => e.slug === s)?.name ?? title(s) : "Home or lists", step: said(r), name: r.os.at(-1)?.buyer ?? "" }; }),
    notes: notes.slice(0, 40).map((n) => ({ at: new Date(n.t).toISOString(), text: n.x })), liveEvents: list.filter((x) => !x.test).length
  };
}

/** An organiser sees the numbers of his own events only, never names or other organisers. Last 30 days. */
export async function getEventViews(slugs: string[], host: string | null, now = Date.now()): Promise<Record<string, { views: number; visitors: number; form: number }>> {
  if (!slugs.length) return {};
  const web = getCounter(host); if (!web) return {};
  const days = daysOf("month", now), [visits, hits] = await Promise.all([web.visits(days), hitsByDay(web)]);
  return Object.fromEntries(slugs.map((s) => {
    const p = `/events/${s}`, mine = visits.filter((v) => v.p.includes(p) || v.fp === p);
    return [s, { views: Math.max(mine.length, days.reduce((a, d) => a + (hits[d]?.[`p:${s}`] ?? 0), 0)), visitors: mine.length, form: mine.filter((v) => v.fp === p).length }];
  }));
}
