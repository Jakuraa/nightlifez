import { callBot } from "../marketplace/bridge.ts";
import { cleanSource, sourceName } from "../insights/ads.ts";
import { getInsights, type Group, type Period } from "../insights/service.ts";

interface Num { spend: number; shown: number; reach: number; clicks: number; freq: number; landed: number; chats: number }
interface Raw { connected: boolean; at?: number; error?: string; stale?: string; ads?: (Num & { id: string; name: string; set: string; campaign: string; status: string })[]; days?: (Num & { day: string })[]; who?: (Num & { age: string; gender: string })[]; where?: (Num & { app: string; spot: string })[]; places?: (Num & { name: string })[]; hours?: (Num & { hour: number })[]; plans?: Plan[]; purse?: { spent: number; cap: number; ok: boolean } | null }
export interface Plan { name: string; status: string; budget: number; daily: boolean; left: number; end: string | null }
export interface AdRow { id: string; name: string; campaign: string; status: string; spend: number; shown: number; clicks: number; visitors: number; booked: number; filled: number; paid: number; sales: number; quick: number | null }
export interface AdsView { connected: boolean; error: string; updated: string | null; total: { spend: number; shown: number; reach: number; clicks: number; visitors: number; booked: number; filled: number; paid: number; sales: number }; ads: AdRow[]; days: { day: string; spend: number; clicks: number }[]; who: { name: string; spend: number; clicks: number; shown: number }[]; where: { name: string; spend: number; clicks: number; shown: number }[]; places: { name: string; spend: number; clicks: number; shown: number }[]; hours: { name: string; spend: number; clicks: number }[]; plans: Plan[]; purse: { spent: number; cap: number; ok: boolean } | null }

const ist = (t: number) => new Date(t + 330 * 6e4).toISOString().slice(0, 10), DAY = 864e5;
export const range = (p: Period, now = Date.now()): [string, string] => (p === "today" ? [ist(now), ist(now)] : p === "yesterday" ? [ist(now - DAY), ist(now - DAY)] : [ist(now - (p === "week" ? 6 : 29) * DAY), ist(now)]);
/** Names an ad the way the visitor counter does, so both lists meet. */
const TOWN: [RegExp, string][] = [[/bengaluru|bangalore/i, "blr"], [/chennai/i, "chn"], [/hyderabad/i, "hyd"], [/coimbatore/i, "cbe"]], SHOW: [RegExp, string][] = [[/affair|stranger/i, "affair"], [/mingle/i, "mingle"], [/secret/i, "secret"], [/flirt/i, "flirt"], [/speed/i, "speed"]];
export function codeOf(ad: { id: string; name: string; set: string }): string {
  const known = cleanSource(ad.id); if (known && known !== ad.id) return known;
  const t = TOWN.find(([r]) => r.test(ad.set) || r.test(ad.name))?.[1], s = SHOW.find(([r]) => r.test(ad.name))?.[1];
  return t && s ? `${t}-${s}` : "";
}
const clock = (h: number) => `${h % 12 || 12} ${h < 12 ? "AM" : "PM"}`;
const tidy = (s: string) => s.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());

/** What Meta says about the ads, next to what those visitors did on our website. */
export async function getAds(period: Period, host: string | null, now = Date.now()): Promise<AdsView> {
  const [since, until] = range(period, now), [raw, ins] = await Promise.all([callBot<Raw>("__ads", "ads", since, until), getInsights(period, host, now)]);
  const ours = new Map<string, Group>(ins.groups.ad.map((g) => [g.name, g])), used = new Set<string>();
  // Two Meta ads can carry one name (an old campaign and the new one). The visitors belong to the one that opens the website.
  const rows: AdRow[] = [...(raw.ads ?? [])].sort((a, b) => b.landed - a.landed || b.clicks - a.clicks).map((a) => {
    const code = codeOf(a), name = code ? sourceName(code) : "", g = name && !used.has(name) ? ours.get(name) : undefined; if (g) used.add(name); // two Meta ads with one name: the visitors count once
    return { id: a.id, name: name || a.name, campaign: a.campaign, status: a.status, spend: a.spend, shown: a.shown, clicks: a.clicks, visitors: g?.visitors ?? 0, booked: g?.form ?? 0, filled: g?.filled ?? 0, paid: g?.paid ?? 0, sales: g?.sales ?? 0, quick: g?.quick ?? null };
  });
  for (const [name, g] of ours) if (!used.has(name) && name.includes(" · ")) rows.push({ id: name, name, campaign: "", status: "", spend: 0, shown: 0, clicks: 0, visitors: g.visitors, booked: g.form, filled: g.filled, paid: g.paid, sales: g.sales, quick: g.quick });
  const sum = (k: "spend" | "shown" | "clicks" | "visitors" | "booked" | "filled" | "paid" | "sales") => rows.reduce((a, r) => a + r[k], 0);
  const join = (l: { name: string; spend: number; clicks: number; shown: number }[]) => [...l.reduce((m, x) => { const o = m.get(x.name) ?? { name: x.name, spend: 0, clicks: 0, shown: 0 }; o.spend += x.spend; o.clicks += x.clicks; o.shown += x.shown; return m.set(x.name, o); }, new Map<string, { name: string; spend: number; clicks: number; shown: number }>()).values()].sort((a, b) => b.spend - a.spend);
  return {
    connected: raw.connected, error: raw.error ?? raw.stale ?? "", updated: raw.at ? new Date(raw.at).toISOString() : null,
    total: { spend: sum("spend"), shown: sum("shown"), reach: Math.max(0, ...(raw.days ?? []).map((d) => d.reach)), clicks: sum("clicks"), visitors: sum("visitors"), booked: sum("booked"), filled: sum("filled"), paid: sum("paid"), sales: sum("sales") },
    ads: rows.sort((a, b) => b.spend - a.spend || b.visitors - a.visitors), days: (raw.days ?? []).map((d) => ({ day: d.day, spend: d.spend, clicks: d.clicks })),
    who: join((raw.who ?? []).map((x) => ({ ...x, name: `${x.gender === "female" ? "Women" : x.gender === "male" ? "Men" : "Not known"}, ${x.age}` }))), where: join((raw.where ?? []).map((x) => ({ ...x, name: `${tidy(x.app)}, ${tidy(x.spot.replace(/^(instagram|facebook)_/, "")).toLowerCase()}` }))),
    places: join(raw.places ?? []), hours: [...(raw.hours ?? [])].sort((a, b) => a.hour - b.hour).map((x) => ({ name: clock(x.hour), spend: x.spend, clicks: x.clicks })), plans: (raw.plans ?? []).filter((p) => p.status === "ACTIVE" || p.left > 0).sort((a, b) => Number(b.status === "ACTIVE") - Number(a.status === "ACTIVE")), purse: raw.purse ?? null
  };
}
