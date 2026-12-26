import { callBot, getShopBridge } from "../marketplace/bridge.ts";
import type { Period } from "../insights/service.ts";
import { range } from "./ads.ts";

export const COST_KINDS = ["Server", "Venue", "Staff", "Marketing", "Other"];
export interface Cost { id: string; day: string; what: string; kind: string; amount: number; monthly: boolean; end: string | null }
export interface Results { since: string; until: string; sales: number; passes: number; orders: number; /** what belongs to organisers out of these sales */ organisers: number; ads: number | null; adsError: string; costs: { id: string; what: string; kind: string; amount: number; day: string; monthly: boolean; ended: boolean }[]; kinds: { name: string; amount: number }[]; spent: number; result: number; days: { day: string; in: number; out: number }[]; all: Cost[] }
const DAY = 864e5, ist = (t: number) => new Date(t + 330 * 6e4).toISOString().slice(0, 10), utc = (d: string) => Date.parse(`${d}T00:00:00Z`);
const daysOf = (a: string, b: string) => { const l: string[] = []; for (let t = utc(a); t <= utc(b); t += DAY) l.push(new Date(t).toISOString().slice(0, 10)); return l; };
/** The days inside [since, until] on which a cost is paid. A monthly cost is paid on the same day of every month, or on the month's last day. */
export function paidOn(c: Cost, since: string, until: string): string[] {
  if (!c.monthly) return c.day >= since && c.day <= until ? [c.day] : [];
  const want = Number(c.day.slice(8)); return daysOf(since > c.day ? since : c.day, c.end && c.end < until ? c.end : until).filter((d) => { const last = new Date(Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)), 0)).getUTCDate(); return Number(d.slice(8)) === Math.min(want, last); });
}

/** Sales, ad spend and other costs in one time. Test orders never count. */
export async function getResults(period: Period, now = Date.now()): Promise<Results> {
  const [since, until] = range(period, now), [orders, ads, all] = await Promise.all([getShopBridge()?.orders() ?? [], callBot<{ connected: boolean; error?: string; stale?: string; days?: { day: string; spend: number }[] }>("__ads", "ads", since, until), callBot<Cost[]>("__share", "costs")]);
  const sold = orders.filter((o) => o.status === "paid" && !o.test).map((o) => ({ ...o, day: ist(o.paidAt ?? o.at) })).filter((o) => o.day >= since && o.day <= until), ok = ads.connected && Array.isArray(ads.days), adDay = new Map((ads.days ?? []).map((d) => [d.day, d.spend]));
  const costs = all.flatMap((c) => paidOn(c, since, until).map((day) => ({ id: c.id, what: c.what, kind: c.kind, amount: c.amount, day, monthly: c.monthly, ended: Boolean(c.end) }))).sort((a, b) => (a.day < b.day ? 1 : -1));
  const sum = (l: number[]) => Math.round(l.reduce((a, b) => a + b, 0) * 100) / 100, adSum = sum([...adDay.values()]), kinds = new Map<string, number>(ok ? [["Ads on Instagram", adSum]] : []); for (const c of costs) kinds.set(c.kind, (kinds.get(c.kind) ?? 0) + c.amount);
  const sales = sum(sold.map((o) => o.total)), organisers = sum(sold.filter((o) => o.oid).map((o) => (o as { tickets?: number }).tickets ?? o.total)), spent = sum([...kinds.values()]);
  return { since, until, sales, passes: sold.reduce((a, o) => a + o.qty, 0), orders: sold.length, organisers, ads: ok ? adSum : null, adsError: ads.connected ? ads.error ?? "" : "Meta is not connected", costs, kinds: [...kinds].map(([name, amount]) => ({ name, amount })).filter((k) => k.amount).sort((a, b) => b.amount - a.amount), spent, result: sum([sales, -organisers, -spent]), all,
    days: daysOf(since, until).map((day) => ({ day, in: sum(sold.filter((o) => o.day === day).map((o) => o.total)), out: sum([adDay.get(day) ?? 0, ...costs.filter((c) => c.day === day).map((c) => c.amount)]) })) };
}
