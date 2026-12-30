import type { TeamRole, Power } from "@/lib/marketplace/team";
import type { AdRow } from "@/lib/marketplace/adrun";
import type { Extras } from "@/lib/marketplace/events";
import type { Tags, SourceRow } from "@/lib/marketplace/links";
import type { Insights } from "@/lib/insights/service";
import type { ReachBase } from "@/lib/marketplace/score";
import type { Settings } from "@/lib/marketplace/settings";

export interface EvType { id: string; name: string; price: number; buyerPays: number; tickets: number; admits: number; sold: number; from: string; until: string; min: number; max: number; hidden: boolean; after: string; perks: string; /** paid at the door */ rest: number; /** price at the venue without a booking */ door: number; validDays: number | null }
export type EvExtras = Extras;
export interface Ev { who: { people: number; men: number; women: number }; asks: number; reserved: { waiting: number; people: number }; extras: Extras; codes: number; views: { views: number; visitors: number; form: number }; slug: string; id: string; title: string; status: string; photo: string; photoId: string; venueName: string; venueAddress: string; about: string; category: string; city: string; types: EvType[]; price: number; buyerPays: number; tickets: number; sold: number; money: number | null; over: boolean; starts: string; ends: string; when: string }
export interface Details { status: string; contact_name?: string; contact_phone?: string; address?: string; social_link?: string | null; gstin?: string | null; pan_last4?: string; account_last4?: string; upi_shown?: string | null; review_note?: string | null; payouts_paused: boolean }
export interface Money {
  totals: { sold: number; passes: number; toCome: number; paidOut: number; owes: number };
  orders: { code: string; event: string; type: string; when: string; qty: number; tickets: number; buyer: string; paidAt: string; stage: string; promo: string; off: number }[];
  ask?: { canAsk: number; today: number; open: { amount: number; at: string } | null };
  payouts: { id: string; amount: number; deductions: number; other: number; orders: number; status: string; reference: string | null; createdAt: string; paidAt: string | null }[];
}
export interface Organiser { id: string; name: string; status: string; role: TeamRole; powers: Power[]; details: Details | null; newTerms?: boolean }
export interface Home { phone: string | null; categories: { id: string; label: string; group: string }[]; cities: { id: string; label: string }[]; channels: string[]; seats: { orgId: string; name: string; role: TeamRole }[]; organiser: Organiser | null; /** new answers to his reports */ answers?: number; /** real visitors of events here, for the estimate */ reach?: ReachBase; events?: Ev[]; money?: Money; settings?: Settings & { slug: string } }
export interface AdsData { sources: SourceRow[]; tags: Tags; ads: Omit<AdRow, "organiser">[]; fromSales: number }
export interface TeamData { team: { id: string; name: string; phone: string; role: TeamRole; addedAt: string; lastSeen: string | null }[]; history: { at: string; who: string; what: string }[] }
export type Numbers = Insights & { customers: { buyers: number; back: number; each: number; groups: { name: string; people: number }[]; came: number; sold: number } };
export const API = "/api/market/organiser";
/** The chosen organiser goes with every request (somebody can work for more than one). */
export const api = (org: string, q = "") => `${API}?org=${encodeURIComponent(org)}${q ? `&${q}` : ""}`;
export const eventUrl = (slug: string) => `https://nightlifez.com/events/${slug}`;
export const STATE: Record<string, [string, "good" | "bad" | "wait" | ""]> = { PUBLISHED: ["On sale", "good"], PAUSED: ["Paused", "wait"], DRAFT: ["Draft", ""], CANCELLED: ["Cancelled", "bad"] };
export const stateOf = (e: { status: string; over: boolean; sold: number; tickets: number }): [string, "good" | "bad" | "wait" | ""] => (e.status === "PUBLISHED" ? (e.over ? ["Over", ""] : e.sold >= e.tickets ? ["Sold out", "good"] : STATE.PUBLISHED!) : STATE[e.status] ?? [e.status, ""]);
export const ROLE: Record<TeamRole, [string, string]> = { OWNER: ["Owner", "Everything"], MANAGER: ["Manager", "Events, guests, door, numbers and ads. No money."], DOOR: ["Door", "Only the guest list and the scanner."], MARKETING: ["Marketing", "Only the numbers, links and ads."], ACCOUNTS: ["Accounts", "Only sales and settlements."] };
const istNow = () => new Date(Date.now() + 330 * 6e4).toISOString().slice(0, 16);
/** Early bird over, phase 2 not open yet: said in a word next to the ticket. */
export function tierState(t: EvType): string { const n = istNow(); return t.hidden ? "hidden" : t.until && t.until <= n ? "over" : t.from && t.from > n ? "not open yet" : t.after ? `after ${t.after}` : ""; }
