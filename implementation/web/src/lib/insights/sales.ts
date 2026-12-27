import { getShopBridge } from "../marketplace/bridge.ts";
import { db } from "../marketplace/organisers.ts";

/**
 * Everything about an organiser's sales, from his own paid orders: how fast, when, what, with which code, how it will end,
 * and what he can do now. No names and no phone numbers.
 */
export interface Forecast { id: string; title: string; when: string; sold: number; cap: number; daysLeft: number; perDay: number; expected: number; low: number; high: number; how: "your past events" | "the last days" | "too early"; soldOutOn: string | null; need: number; last: { title: string; sold: number } | null }
export interface Sales {
  totals: { tickets: number; free: number; orders: number; sales: number; perOrder: number; off: number; refunded: number };
  before: { tickets: number; sales: number } | null;
  days: { label: string; tickets: number; sales: number }[];
  curve: { labels: string[]; now: number[]; past: number[] | null } | null;
  types: { name: string; event: string; price: number; sold: number; cap: number; sales: number; state: string }[];
  lead: { name: string; value: number }[]; size: { name: string; value: number }[]; heat: number[][]; codes: { code: string; orders: number; tickets: number; off: number; sales: number }[];
  open: { orders: number; money: number; hot: number }; forecast: Forecast[];
  door: { times: { name: string; value: number }[]; came: number; sold: number } | null;
  answers: { q: string; rows: { name: string; value: number }[]; more: number }[];
  tips: { tone: "good" | "act" | "info"; text: string; go?: "events" | "ads" | "door" }[];
}
const ist = (t: number | Date) => new Date(new Date(t).getTime() + 330 * 6e4), dayKey = (t: number | Date) => ist(t).toISOString().slice(0, 10);
const show = (k: string) => new Date(`${k}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
const rs = (n: number) => `₹${n.toLocaleString("en-IN")}`;
interface O { event: string; name: string; qty: number; inr: number; total: number; at: number; type: string; typeName: string; promo: string; off: number; answers: { q: string; a: string }[] | null }
interface E { id: string; title: string; when: string; starts: number; close: number; status: string; created: number; tiers: { id: string; name: string; price: number; cap: number; f: string | null; u: string | null; hidden: boolean }[] }

/** How the rest will sell. With earlier events: the share they had sold at the same distance to the start. Else: the pace of the last days. */
export function forecastOne(e: { sold: number; cap: number; starts: number; perDay: number }, shares: number[], now: number): Pick<Forecast, "expected" | "low" | "high" | "how"> {
  const left = Math.max(0, (e.starts - now) / 864e5), clamp = (n: number) => Math.max(e.sold, Math.min(e.cap, Math.round(n)));
  if (shares.length >= 2 && e.sold >= 5) { const s = [...shares].sort((a, b) => a - b), mid = s[Math.floor(s.length / 2)]!; return { expected: clamp(e.sold / mid), low: clamp(e.sold / s.at(-1)!), high: clamp(e.sold / s[0]!), how: "your past events" }; }
  if (e.sold < 3) return { expected: e.sold, low: e.sold, high: e.cap, how: "too early" };
  return { expected: clamp(e.sold + e.perDay * left), low: clamp(e.sold + e.perDay * left * 0.5), high: clamp(e.sold + e.perDay * left * 1.8), how: "the last days" };
}

export async function getSales(orgId: string, eventId: string | null, days: number, now = Date.now()): Promise<Sales> {
  const pool = await db();
  const [oq, eq, cq, shopOrders] = await Promise.all([
    pool.query("SELECT event_id, event_name, qty, tickets_inr, total_inr, paid_at, type_id, type_name, promo, off_inr, answers_json, refund_state FROM market_orders WHERE organization_id = $1 AND NOT is_test ORDER BY paid_at", [orgId]),
    pool.query("SELECT e.id, e.title, e.date_label, e.starts_at, e.lifecycle_status, COALESCE(e.sales_end, e.starts_at) AS close, (SELECT jsonb_agg(jsonb_build_object('id', SUBSTRING(t.id FROM LENGTH('tier_' || e.id || '_') + 1), 'name', t.name, 'price', t.price_inr, 'cap', t.total_quota, 'f', t.sale_starts, 'u', t.sale_ends, 'hidden', t.hidden) ORDER BY t.section_id) FROM ticket_tiers t WHERE t.event_id = e.id) AS tiers FROM events e WHERE e.organization_id = $1 AND e.lifecycle_status <> 'DRAFT'", [orgId]),
    pool.query("SELECT c.event_id, c.people, c.at FROM market_checkins c WHERE c.organization_id = $1 AND ($2::text IS NULL OR c.event_id = $2) ORDER BY c.at", [orgId, eventId]),
    getShopBridge()?.orders().catch(() => []) ?? []
  ]);
  const events: E[] = eq.rows.map((e) => ({ id: String(e.id), title: String(e.title), when: String(e.date_label), starts: new Date(e.starts_at).getTime(), close: new Date(e.close).getTime(), status: String(e.lifecycle_status), created: 0, tiers: e.tiers ?? [] })), byId = new Map(events.map((e) => [e.id, e]));
  const all: O[] = oq.rows.filter((r) => r.refund_state === "NONE").map((r) => ({ event: String(r.event_id), name: String(r.event_name), qty: r.qty, inr: r.tickets_inr, total: r.total_inr, at: new Date(r.paid_at).getTime(), type: String(r.type_id ?? ""), typeName: String(r.type_name ?? "Ticket"), promo: String(r.promo ?? ""), off: r.off_inr ?? 0, answers: r.answers_json }));
  const mine = eventId ? all.filter((o) => o.event === eventId) : all, from = now - days * 864e5, inTime = mine.filter((o) => o.at >= from), prev = mine.filter((o) => o.at < from && o.at >= from - days * 864e5), sum = (l: O[], k: "qty" | "inr" | "off") => l.reduce((a, o) => a + o[k], 0);
  const keys = [...Array(days).keys()].map((i) => dayKey(now - (days - 1 - i) * 864e5)), byDay = new Map(keys.map((k) => [k, { tickets: 0, sales: 0 }]));
  for (const o of inTime) { const d = byDay.get(dayKey(o.at)); if (d) { d.tickets += o.qty; d.sales += o.inr; } }

  const heat = [...Array(7)].map(() => Array<number>(24).fill(0)), lead = new Map(["On the day", "1 day before", "2 to 3 days", "4 to 7 days", "8 to 14 days", "More than 2 weeks"].map((k) => [k, 0])), size = new Map<string, number>(), codes = new Map<string, { orders: number; tickets: number; off: number; sales: number }>(), qs = new Map<string, Map<string, number>>();
  for (const o of inTime) {
    const t = ist(o.at); heat[(t.getUTCDay() + 6) % 7]![t.getUTCHours()]! += o.qty;
    const e = byId.get(o.event); if (e) { const n = Math.round((Date.parse(dayKey(e.starts)) - Date.parse(dayKey(o.at))) / 864e5), k = n <= 0 ? "On the day" : n === 1 ? "1 day before" : n < 4 ? "2 to 3 days" : n < 8 ? "4 to 7 days" : n < 15 ? "8 to 14 days" : "More than 2 weeks"; lead.set(k, lead.get(k)! + o.qty); }
    const z = `${o.qty} ${o.qty === 1 ? "ticket" : "tickets"}`; size.set(z, (size.get(z) ?? 0) + 1);
    if (o.promo) { const c = codes.get(o.promo) ?? { orders: 0, tickets: 0, off: 0, sales: 0 }; c.orders++; c.tickets += o.qty; c.off += o.off; c.sales += o.inr; codes.set(o.promo, c); }
    for (const a of o.answers ?? []) { const m = qs.get(a.q) ?? new Map<string, number>(); m.set(a.a, (m.get(a.a) ?? 0) + 1); qs.set(a.q, m); }
  }
  const soldOf = (e: E, t?: string) => all.filter((o) => o.event === e.id && (t === undefined || o.type === t)).reduce((a, o) => a + o.qty, 0), capOf = (e: E) => e.tiers.reduce((a, t) => a + t.cap, 0);
  const live = events.filter((e) => e.status === "PUBLISHED" && e.close > now).sort((a, b) => a.starts - b.starts), scope = eventId ? events.filter((e) => e.id === eventId) : live;
  const types = scope.flatMap((e) => e.tiers.map((t) => { const l = all.filter((o) => o.event === e.id && o.type === t.id), sold = sum(l, "qty"), over = t.u && Date.parse(t.u) <= now, soon = t.f && Date.parse(t.f) > now; return { name: t.name, event: e.title, price: t.price, sold, cap: t.cap, sales: sum(l, "inr"), state: sold >= t.cap ? "Sold out" : over ? "Over" : soon ? "Not open yet" : t.hidden ? "Hidden" : "On sale" }; }));

  // earlier events, to compare: how much of the final result was sold at the same distance to the start
  const past = events.filter((e) => e.starts < now && e.status !== "CANCELLED" && soldOf(e) >= 10);
  const forecast: Forecast[] = (eventId ? live.filter((e) => e.id === eventId) : live).slice(0, 12).map((e) => {
    const l = all.filter((o) => o.event === e.id), sold = sum(l, "qty"), first = l[0]?.at ?? now, span = (n: number) => Math.max(1, Math.min(n, (now - first) / 864e5)), pace = (n: number) => sum(l.filter((o) => o.at > now - n * 864e5), "qty") / span(n), perDay = 0.6 * pace(3) + 0.4 * pace(7), to = e.starts - now, cap = capOf(e);
    const shares = past.map((p) => { const a = all.filter((o) => o.event === p.id); return sum(a.filter((o) => o.at <= p.starts - to), "qty") / sum(a, "qty"); }).filter((s) => s >= 0.05), f = forecastOne({ sold, cap, starts: e.starts, perDay }, shares, now), daysLeft = Math.max(0, Math.round((Date.parse(dayKey(e.starts)) - Date.parse(dayKey(now))) / 864e5)), rest = cap - sold, when = perDay > 0 && f.how !== "too early" ? now + (rest / perDay) * 864e5 : Infinity;
    const same = past.filter((p) => p.title.trim().toLowerCase() === e.title.trim().toLowerCase()).sort((a, b) => b.starts - a.starts)[0] ?? [...past].sort((a, b) => b.starts - a.starts)[0];
    return { id: e.id, title: e.title, when: e.when, sold, cap, daysLeft, perDay: Math.round(perDay * 10) / 10, ...f, soldOutOn: rest > 0 && when < e.close ? show(dayKey(when)) : null, need: Math.ceil(rest / (daysLeft + 1)), last: same ? { title: `${same.title}, ${show(dayKey(same.starts))}`, sold: sum(all.filter((o) => o.event === same.id && o.at <= same.starts - to), "qty") } : null };
  });
  let curve: Sales["curve"] = null;
  const one = eventId ? byId.get(eventId) : live.length === 1 ? live[0] : undefined;
  if (one) { // one event: all tickets so far, day by day, next to the last event at the same distance
    const l = all.filter((o) => o.event === one.id), start = l[0]?.at;
    if (start) { const end = Math.min(now, one.starts), n = Math.min(90, Math.max(2, Math.ceil((Date.parse(dayKey(end)) - Date.parse(dayKey(start))) / 864e5) + 1)), ks = [...Array(n).keys()].map((i) => dayKey(end - (n - 1 - i) * 864e5)), at = (x: O[], k: string) => sum(x.filter((o) => dayKey(o.at) <= k), "qty"), p = past.filter((x) => x.id !== one.id).sort((a, b) => b.starts - a.starts)[0], pl = p ? all.filter((o) => o.event === p.id) : [];
      curve = { labels: ks.map(show), now: ks.map((k) => at(l, k)), past: p ? ks.map((k) => at(pl, dayKey(p.starts - (Date.parse(dayKey(one.starts)) - Date.parse(k))))) : null }; }
  }
  const openOrders = shopOrders.filter((o) => o.oid === orgId && !o.kind && !o.test && o.status !== "paid" && o.status !== "changed" && o.total > 0 && now - o.at < 3 * 864e5 && (!eventId || o.eid === eventId)), open = { orders: openOrders.length, money: openOrders.reduce((a, o) => a + (o.tickets ?? o.total), 0), hot: openOrders.filter((o) => now - o.at < 6 * 36e5).length };

  const over = (eventId ? events.filter((e) => e.id === eventId) : events).filter((e) => e.starts < now && e.status !== "CANCELLED"), came = cq.rows.filter((c) => over.some((e) => e.id === String(c.event_id)));
  const slots = new Map<string, number>(); for (const c of came) { const e = byId.get(String(c.event_id))!, m = Math.floor((new Date(c.at).getTime() - e.starts) / 18e5) * 30, k = m < 0 ? "Before the start" : m >= 240 ? "After 4 hours" : `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")} after start`; slots.set(k, (slots.get(k) ?? 0) + c.people); }
  const door = came.length ? { times: [...slots].map(([name, value]) => ({ name, value })), came: came.reduce((a, c) => a + c.people, 0), sold: over.reduce((a, e) => a + soldOf(e), 0) } : null;

  const tips: Sales["tips"] = [], rate = (e: E) => soldOf(e) / Math.max(1, capOf(e));
  for (const e of eventId ? live.filter((x) => x.id === eventId) : live.slice(0, 5)) {
    const f = forecast.find((x) => x.id === e.id)!, d = f.daysLeft;
    if (rate(e) >= 1) tips.push({ tone: "good", text: `${e.title} is sold out. Add more tickets if the place allows it.`, go: "events" });
    else if (rate(e) >= 0.8) tips.push({ tone: "good", text: `${e.title}: ${Math.round(rate(e) * 100)}% is sold. A small price step up for the last tickets is safe now.`, go: "events" });
    else if (f.how !== "too early" && f.expected < f.cap * 0.6 && d <= 10) tips.push({ tone: "act", text: `${e.title} heads for about ${f.expected} of ${f.cap} tickets. You need ${f.need} a day, you sell ${f.perDay}. Share the link again or run an ad today.`, go: "ads" });
    else if (f.sold === 0 && d <= 14) tips.push({ tone: "act", text: `${e.title} has no sale yet and starts ${d ? `in ${d} ${d === 1 ? "day" : "days"}` : "today"}. Send the link to your own people first, they buy fastest.`, go: "events" });
    for (const t of e.tiers) { const n = soldOf(e, t.id), left = t.cap - n; if (t.u && Date.parse(t.u) > now && Date.parse(t.u) - now < 2 * 864e5 && left > 0) tips.push({ tone: "act", text: `“${t.name}” of ${e.title} ends ${show(dayKey(Date.parse(t.u)))}. ${left} are left. Tell your people today.`, go: "events" }); }
  }
  if (open.orders) tips.push({ tone: "act", text: `${open.orders} ${open.orders === 1 ? "person has" : "people have"} booked but not paid, worth ${rs(open.money)}. We remind them on WhatsApp. A story from you helps too.` });
  const best = heat.flatMap((r, d) => r.map((n, h) => ({ n, d, h }))).sort((a, b) => b.n - a.n)[0]; if (best && sum(inTime, "qty") >= 20) tips.push({ tone: "info", text: `Most tickets sell on ${["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"][best.d]} around ${best.h % 12 || 12} ${best.h < 12 ? "AM" : "PM"}. Post one hour earlier.` });
  if (door && door.sold >= 20 && door.came / door.sold < 0.75) tips.push({ tone: "info", text: `${Math.round((1 - door.came / door.sold) * 100)}% of the people with a ticket did not come. For free tickets you can give out a few more than you have places.`, go: "door" });
  const paidT = inTime.filter((o) => o.total > 0);
  return {
    totals: { tickets: sum(inTime, "qty"), free: sum(inTime.filter((o) => o.total === 0), "qty"), orders: inTime.length, sales: sum(inTime, "inr"), perOrder: paidT.length ? Math.round(sum(paidT, "inr") / paidT.length) : 0, off: sum(inTime, "off"), refunded: oq.rows.filter((r) => r.refund_state !== "NONE" && (!eventId || String(r.event_id) === eventId) && new Date(r.paid_at).getTime() >= from).reduce((a, r) => a + r.qty, 0) },
    before: prev.length ? { tickets: sum(prev, "qty"), sales: sum(prev, "inr") } : null,
    days: keys.map((k) => ({ label: show(k), ...byDay.get(k)! })), curve, types, lead: [...lead].map(([name, value]) => ({ name, value })), size: [...size].sort().map(([name, value]) => ({ name, value })), heat,
    codes: [...codes].map(([code, c]) => ({ code, ...c })).sort((a, b) => b.tickets - a.tickets), open, forecast, door,
    answers: [...qs].map(([q, m]) => { const l = [...m].sort((a, b) => b[1] - a[1]); return { q, rows: l.slice(0, 8).map(([name, value]) => ({ name, value })), more: Math.max(0, l.length - 8) }; }), tips: tips.slice(0, 6)
  };
}
