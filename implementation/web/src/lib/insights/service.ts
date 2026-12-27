import { getCounter, getOwnerNotes, getShopBridge, type AnyOrder, type Counter, type ShopItem, type Visit } from "../marketplace/bridge.ts";
import { sourceName, cleanSource } from "./ads.ts";
import { behaviour, type Behaviour } from "./behaviour.ts";

export type Period = "today" | "yesterday" | "week" | "month";
const DAYS: Record<Period, number[]> = { today: [0], yesterday: [1], week: [0, 1, 2, 3, 4, 5, 6], month: [...Array(30).keys()] };
export const asPeriod = (s: string | null): Period => (s && s in DAYS ? (s as Period) : "today");
const ist = (t: number) => new Date(t + 330 * 6e4).toISOString();
const CAT: Record<string, string> = { meet: "Meetups", club: "Club nights", party: "Parties", trips: "Trips", games: "Games", music: "Live music", comedy: "Comedy", fun: "Workshops", nye: "New Year", other: "Other pages" };
const TOWN = (slug: string, it?: ShopItem) => it?.city ?? it?.town ?? (/-(chennai|hyderabad|coimbatore|kochi)$/.exec(slug)?.[1]?.replace(/^./, (c) => c.toUpperCase()) ?? "Bengaluru");
const title = (s: string) => s.replace(/-/g, " ").replace(/^./, (c) => c.toUpperCase());

export interface Steps { visitors: number; event: number; form: number; typed: number; filled: number; chat: number; paid: number; sales: number }
export type By = "ad" | "show" | "adcity" | "city" | "phone" | "hour" | "kind";
export type Group = Steps & { name: string; seconds: number | null; quick: number | null };
export interface EventRow { slug: string; name: string; category: string; categoryName: string; city: string; organiser: string; views: number; visitors: number; form: number; filled: number; paid: number; sales: number; live: boolean }
export interface VisitorRow { day: string; id: string; seconds: number | null; at: string; from: string; city: string; phone: string; pages: number; page: string; step: string; name: string }
export interface Insights {
  updated: string; period: Period; online: number; views: number; steps: Steps;
  timeline: { label: string; visitors: number; booked: number; paid: number }[];
  ads: (Steps & { name: string })[]; events: EventRow[]; categories: { id: string; name: string; events: number; views: number; visitors: number; form: number; paid: number; sales: number }[];
  cities: { name: string; visitors: number }[]; phones: { name: string; visitors: number }[]; visitors: VisitorRow[]; notes: { at: string; text: string }[]; liveEvents: number;
  /** same length of time before, for the arrows. Today is compared with yesterday up to the same hour. */
  before: { steps: Steps; views: number; label: string } | null;
  /** the step where most people stop */
  loss: { from: keyof Steps; to: keyof Steps; lost: number; share: number } | null;
  quality: { measured: number; seconds: number | null; quick: number; onePage: number; deep: number; returning: number };
  groups: Record<By, Group[]>; audience: { group: string; filled: number; chat: number; paid: number; sales: number }[]; formStops: { name: string; people: number }[];
  behaviour: Behaviour;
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
export async function getInsights(period: Period, host: string | null, now = Date.now(), scope: Scope | null = null): Promise<Insights> {
  const days = DAYS[period].map((i) => ist(now - i * 864e5).slice(0, 10)), web = getCounter(host), shop = getShopBridge();
  const back = period === "month" ? [] : DAYS[period].map((i) => ist(now - (i + days.length) * 864e5).slice(0, 10));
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
  const rows = visits.map(toRow).sort((a, b) => b.l - a.l);

  const views: Record<string, number> = {}; let all = 0;
  for (const d of days) for (const [k, n] of Object.entries(hits[d] ?? {})) { if (scope ? k.startsWith("p:") : k === "view") all += n; if (k.startsWith("p:")) views[k.slice(2)] = (views[k.slice(2)] ?? 0) + n; }
  // An event sold in this period counts even if the buyer came straight from WhatsApp.
  const sold = orders.filter((o) => o.status === "paid" && days.includes(ist(o.paidAt ?? o.at).slice(0, 10)));
  const slugs = new Set([...list.filter((x) => !x.test).map((x) => x.slug), ...Object.keys(views), ...rows.flatMap((r) => r.slugs), ...sold.map((o) => o.slug)].filter(Boolean));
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
  const oldRows = old.map(toRow).filter((r) => period !== "today" || r.t <= now - 864e5);
  const before = back.length ? { steps: plus(oldRows), views: oldRows.reduce((a, r) => a + r.n, 0), label: period === "today" ? "yesterday at this time" : period === "yesterday" ? "the day before" : "the 7 days before" } : null;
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
  const asked = orders.filter((o) => days.includes(ist(o.at).slice(0, 10))), sex: Record<string, string> = { Man: "Men", Woman: "Women", Other: "Other" }, people = new Map<string, AnyOrder[]>();
  for (const o of asked) { const k = `${sex[o.gender ?? ""] ?? "Not given"}, ${ageGroup(o.age)}`; people.set(k, [...(people.get(k) ?? []), o]); }
  const uniq = (l: AnyOrder[]) => new Set(l.map((o) => o.wa ?? `${o.buyer}|${o.age}`)).size;
  const audience = [...people].map(([group, l]) => { const p = l.filter((o) => o.status === "paid"); return { group, filled: uniq(l), chat: uniq(l.filter((o) => o.wa)), paid: uniq(p), sales: p.reduce((a, o) => a + o.total, 0) }; }).sort((a, b) => b.paid - a.paid || b.filled - a.filled);
  const formStops = count(rows.filter((r) => r.er && !r.o).map((r) => STOP[r.er!] ?? "Other")).map((x) => ({ name: x.name, people: x.visitors }));
  const said = (r: Row) => (r.step.paid ? "Paid" : r.step.chat ? "In WhatsApp, not paid" : r.step.filled ? "Filled the form, did not press Send" : r.step.typed ? "Started the form, did not finish" : r.step.form ? "Opened the form" : r.step.event ? "Looked at an event" : "Only looked");
  return {
    updated: new Date(now).toISOString(), period, online: rows.filter((r) => now - r.l < 5 * 6e4).length, views: Math.max(all, rows.reduce((a, r) => a + r.n, 0)), steps,
    timeline: labels.map((k) => ({ label: short ? `${Number(k) % 12 || 12} ${Number(k) < 12 ? "AM" : "PM"}` : new Date(k + "T00:00:00Z").toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" }), visitors: rows.filter((r) => bucket(r.t) === k).length, booked: rows.filter((r) => r.step.form && bucket(r.t) === k).length, paid: sold.filter((o) => bucket(o.paidAt ?? o.at) === k).length })),
    before, loss, behaviour: behaviour(rows, days.map((x) => hits[x] ?? {}), (s) => items.get(s)?.name ?? title(s), (s) => items.get(s)?.nights ?? []), quality, groups, audience, formStops, ads: groups.ad, events, categories, cities: count(rows.map((r) => r.ct || "Unknown")).slice(0, 15), phones: count(rows.map((r) => r.dv || "Unknown")),
    visitors: rows.slice(0, 300).map((r) => { const s = r.slugs.at(-1); return { day: r.d, id: r.v, seconds: r.m ? r.a ?? 0 : null, at: new Date(r.t).toISOString(), from: nameOf(r.s), city: r.ct || "Unknown", phone: r.dv, pages: r.n, page: s ? events.find((e) => e.slug === s)?.name ?? title(s) : "Home or lists", step: said(r), name: r.os.at(-1)?.buyer ?? "" }; }),
    notes: notes.slice(0, 40).map((n) => ({ at: new Date(n.t).toISOString(), text: n.x })), liveEvents: list.filter((x) => !x.test).length
  };
}

/** An organiser sees the numbers of his own events only, never names or other organisers. Last 30 days. */
export async function getEventViews(slugs: string[], host: string | null, now = Date.now()): Promise<Record<string, { views: number; visitors: number; form: number }>> {
  if (!slugs.length) return {};
  const web = getCounter(host); if (!web) return {};
  const days = DAYS.month.map((i) => ist(now - i * 864e5).slice(0, 10)), [visits, hits] = await Promise.all([web.visits(days), hitsByDay(web)]);
  return Object.fromEntries(slugs.map((s) => {
    const p = `/events/${s}`, mine = visits.filter((v) => v.p.includes(p) || v.fp === p);
    return [s, { views: Math.max(mine.length, days.reduce((a, d) => a + (hits[d]?.[`p:${s}`] ?? 0), 0)), visitors: mine.length, form: mine.filter((v) => v.fp === p).length }];
  }));
}
