import crypto from "node:crypto";

import { hasPermission, type AuthSessionView, type Permission } from "@nightlifez/shared";
import { getSessionFromRequest } from "../authStore.ts";
import { callBot } from "../marketplace/bridge.ts";
import { accessOf, type Access } from "./people.ts";
import { masked, TABS, type Level, type Tab } from "./powers.ts";

export const noStore = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };
export const hostOf = (r: Request) => r.headers.get("x-forwarded-host") || r.headers.get("host");
export const failed = (e: unknown, status = 400) => Response.json({ error: e instanceof Error ? e.message : String(e) }, { status, headers: noStore });

/** The owner's private numbers link: reads numbers only, never customers, chats or money. */
export function hasStatsKey(request: Request): boolean {
  const key = request.headers.get("x-stats-key") ?? "", want = process.env.NIGHTLIFEZ_STATS_KEY?.trim() ?? "";
  return want.length >= 24 && key.length === want.length && crypto.timingSafeEqual(Buffer.from(key), Buffer.from(want));
}
export interface Actor { id: string; email: string | null; role: string }
export { TABS, type Tab } from "./powers.ts";
export interface Viewer { kind: "admin" | "staff" | "owner-link" | "investor" | "team"; name: string; tabs: Tab[]; /** pages where this person may change things */ write: Tab[]; main: boolean; papers: boolean; phones: boolean }
/** What a private link opens. Investors: results and performance. Team: website and ads in detail. Nobody here sees customers, chats or phone numbers. */
const LINK: Record<"owner-link" | "investor" | "team", Tab[]> = { "owner-link": ["home", "results", "behaviour", "ads", "instagram"], investor: ["home", "results", "behaviour", "ads", "instagram"], team: ["home", "behaviour", "ads", "instagram"] };
const NO = { look: "You can only look here. Ask the super admin if you need to change this.", closed: "This is not open for you.", boss: "Only a super admin can do this.", main: "Only the main owner can do this.", papers: "ID papers and bank numbers are closed for you.", phones: "Phone numbers and chats are closed for you." };

/** One question for one page: may this person look ("r") or change ("w")? With several pages, one of them is enough. */
export interface Need { on?: Tab | Tab[]; level?: Level; boss?: boolean; main?: boolean; papers?: boolean; phones?: boolean; /** an older role with this power also passes */ or?: Permission }
export interface Pass { actor: Actor; access: Access; session: AuthSessionView; /** hides phone numbers for people who may not see them */ show: <T>(v: T) => T }
/** The one door of every admin address. The page hides buttons, but only this decides. */
export async function gate(request: Request, need: Need): Promise<Pass | { response: Response }> {
  const session = await getSessionFromRequest(request);
  if (!session.user) return { response: failed("Authentication required.", 401) }; if (session.user.status === "SUSPENDED") return { response: failed("This account is blocked.", 403) };
  const access = await accessOf(session), no = (why: string) => ({ response: failed(why, 403) }), empty: Access = { boss: false, main: false, papers: false, phones: false, can: {}, template: "role" };
  const pass = (a: Access): Pass => ({ actor: { id: session.user!.id, email: session.user!.email, role: session.roles.find((r) => r !== "attendee") ?? (a.boss ? "platform_super_admin" : `access_${a.template}`) }, access: a, session, show: (v) => (a.phones ? v : masked(v)) });
  if (need.or && hasPermission(session.assignments, need.or)) return pass(access ?? empty);
  if (!access) return no("This account has no access. Forbidden."); if (need.main && !access.main) return no(NO.main); if (need.boss && !access.boss) return no(NO.boss);
  const tabs = need.on ? [need.on].flat() : []; if (tabs.length) { if (!tabs.some((t) => access.can[t])) return no(NO.closed); if (need.level === "w" && !tabs.some((t) => access.can[t] === "w")) return no(NO.look); }
  if (need.papers && !access.papers) return no(NO.papers); if (need.phones && !access.phones) return no(NO.phones);
  return pass(access);
}
/** Who may read the numbers: a login with the power, the owner's link, or a private link he gave to somebody. */
export async function viewer(request: Request, tab: Tab): Promise<{ viewer: Viewer } | { response: Response }> {
  const key = request.headers.get("x-stats-key");
  if (key !== null) {
    const seen = hasStatsKey(request) ? { kind: "owner-link" as const, name: "" } : /^[a-z0-9]{36}$/.test(key) ? await callBot<{ kind: "investor" | "team"; name: string } | null>("__share", "linkSee", key) : null;
    if (!seen) return { response: failed("This private link is not valid any more.", 401) };
    return LINK[seen.kind].includes(tab) ? { viewer: { ...seen, tabs: LINK[seen.kind], write: [], main: false, papers: false, phones: false } } : { response: failed("This is not open for your link.", 403) };
  }
  const g = await gate(request, { on: tab }); if ("response" in g) return g; const a = g.access;
  return { viewer: { kind: a.boss ? "admin" : "staff", name: g.session.user!.fullName ?? "", tabs: TABS.filter((t) => a.can[t]), write: TABS.filter((t) => a.can[t] === "w"), main: a.main, papers: a.papers, phones: a.phones } };
}
