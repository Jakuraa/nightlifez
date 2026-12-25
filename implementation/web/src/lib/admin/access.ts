import crypto from "node:crypto";
import { NextResponse } from "next/server";
import type { Permission } from "@nightlifez/shared";
import { assertAuthorized } from "@/lib/auth";
import { getSessionFromRequest } from "@/lib/authStore";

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
