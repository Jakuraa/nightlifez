import { callBot } from "../marketplace/bridge.ts";
import { getInsights, type Period } from "../insights/service.ts";
import { range } from "./ads.ts";

export interface Post { id: string; text: string; kind: string; at: string; url: string; likes: number; comments: number; reach: number; views: number; saved: number; shares: number }
interface Raw { connected: boolean; at?: number; error?: string; stale?: string; user?: string; followers?: number; posts?: number; reach?: number; views?: number; profile?: number; links?: number; engaged?: number; actions?: number; from?: { name: string; people: number }[]; days?: { day: string; people: number }[]; list?: Post[] }
export interface InstagramView { connected: boolean; error: string; updated: string | null; user: string; followers: number; reach: number; views: number; profile: number; engaged: number; actions: number; from: { name: string; people: number }[]; days: { day: string; people: number }[]; posts: Post[]; /** people who came to the website over the link in the profile, counted by us */ site: { visitors: number; booked: number; filled: number; paid: number; seconds: number | null } }
const FROM: Record<string, string> = { AD: "Ads", REEL: "Reels", POST: "Posts", CAROUSEL_CONTAINER: "Posts", STORY: "Stories", IGTV: "Videos" };

/** What Instagram says about our page, next to what its visitors did on the website. */
export async function getInstagram(period: Period, host: string | null, now = Date.now()): Promise<InstagramView> {
  const [since, until] = range(period, now), [r, ins] = await Promise.all([callBot<Raw>("__ads", "insta", since, until), getInsights(period, host, now)]);
  const g = ins.groups.ad.find((x) => x.name === "Instagram profile link"), from = new Map<string, number>(); for (const x of r.from ?? []) { const k = FROM[x.name] ?? "Other"; from.set(k, (from.get(k) ?? 0) + x.people); }
  return { connected: r.connected, error: r.error ?? r.stale ?? "", updated: r.at ? new Date(r.at).toISOString() : null, user: r.user ?? "", followers: r.followers ?? 0, reach: r.reach ?? 0, views: r.views ?? 0, profile: r.profile ?? 0, engaged: r.engaged ?? 0, actions: r.actions ?? 0,
    from: [...from].map(([name, people]) => ({ name, people })).sort((a, b) => b.people - a.people), days: (r.days ?? []).filter((d) => d.day >= since && d.day <= until), posts: r.list ?? [], site: { visitors: g?.visitors ?? 0, booked: g?.form ?? 0, filled: g?.filled ?? 0, paid: g?.paid ?? 0, seconds: g?.seconds ?? null } };
}
