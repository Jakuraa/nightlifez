import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { hasPermission, type Permission } from "@nightlifez/shared";
import { assertAuthorized } from "@/lib/auth";
import { getSessionFromRequest } from "@/lib/authStore";
import { callBot } from "@/lib/marketplace/bridge";

export const noStore = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };
export const hostOf = (r: Request) => r.headers.get("x-forwarded-host") || r.headers.get("host");
export const failed = (e: unknown, status = 400) => NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status, headers: noStore });

/** The owner's private numbers link: reads numbers only, never customers, chats or money. */
export function hasStatsKey(request: Request): boolean {
  const key = request.headers.get("x-stats-key") ?? "", want = process.env.NIGHTLIFEZ_STATS_KEY?.trim() ?? "";
  return want.length >= 24 && key.length === want.length && crypto.timingSafeEqual(Buffer.from(key), Buffer.from(want));
}
export interface Actor { id: string; email: string | null; role: string }
/** Every permission in the list is needed. */
export async function allow(request: Request, ...need: Permission[]): Promise<{ actor: Actor } | { response: Response }> {
  const s = await getSessionFromRequest(request);
  for (const p of need) { const a = assertAuthorized(s, p); if (!a.ok) return { response: a.response }; }
  return { actor: { id: s.user!.id, email: s.user!.email, role: s.roles[0] ?? "platform_super_admin" } };
}

export const TABS = ["home", "results", "behaviour", "ads", "instagram", "customers", "events", "orders", "money", "accounts", "organisers", "whatsapp", "team", "settings"] as const;
export type Tab = (typeof TABS)[number];
export interface Viewer { kind: "admin" | "staff" | "owner-link" | "investor" | "team"; name: string; tabs: Tab[] }
/** What a private link opens. Investors: results and performance. Team: website and ads in detail. Nobody here sees customers, chats or phone numbers. */
const LINK: Record<"owner-link" | "investor" | "team", Tab[]> = { "owner-link": ["home", "results", "behaviour", "ads", "instagram"], investor: ["home", "results", "behaviour", "ads", "instagram"], team: ["home", "behaviour", "ads", "instagram"] };
/** Which login power opens which page. The same rule is checked again by each page's own API. */
const NEED: Partial<Record<Tab, Permission[]>> = { results: ["platform:settlements:operate"], customers: ["platform:users:manage", "platform:bookings:support"], orders: ["platform:users:manage", "platform:bookings:support"], whatsapp: ["platform:users:manage", "platform:bookings:support"], events: ["platform:users:manage", "platform:bookings:support", "platform:settlements:operate"], money: ["platform:settlements:operate"], accounts: ["platform:settlements:operate"], organisers: ["platform:settlements:operate"], team: ["platform:roles:manage"], settings: ["platform:audit:read"] };

/** Who may read the numbers: a login with the power, the owner's link, or a private link he gave to somebody. */
export async function viewer(request: Request, tab: Tab): Promise<{ viewer: Viewer } | { response: Response }> {
  const key = request.headers.get("x-stats-key");
  if (key !== null) {
    const seen = hasStatsKey(request) ? { kind: "owner-link" as const, name: "" } : /^[a-z0-9]{36}$/.test(key) ? await callBot<{ kind: "investor" | "team"; name: string } | null>("__share", "linkSee", key) : null;
    if (!seen) return { response: failed("This private link is not valid any more.", 401) };
    return LINK[seen.kind].includes(tab) ? { viewer: { ...seen, tabs: LINK[seen.kind] } } : { response: failed("This is not open for your link.", 403) };
  }
  const s = await getSessionFromRequest(request), a = assertAuthorized(s, "platform:kpi:read"); if (!a.ok) return { response: a.response };
  const tabs = TABS.filter((t) => (NEED[t] ?? []).every((p) => hasPermission(s.assignments, p)));
  return tabs.includes(tab) ? { viewer: { kind: s.roles.includes("platform_super_admin") ? "admin" : "staff", name: s.user!.fullName ?? "", tabs } } : { response: failed("This is not open for your role.", 403) };
}
