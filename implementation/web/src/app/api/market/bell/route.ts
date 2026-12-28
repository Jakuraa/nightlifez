import { NextResponse } from "next/server";
import { accessOf } from "@/lib/admin/people";
import { getSessionFromRequest } from "@/lib/authStore";
import { getBell, saveBell, seenBell } from "@/lib/marketplace/bell";
import type { Side } from "@/lib/marketplace/bellTypes";
import { HOUSE_ORG_ID } from "@/lib/marketplace/config";
import { pickSeat, seatsOf, type Power } from "@/lib/marketplace/team";
import { checkSharedRateLimit } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";
const json = (v: unknown, status = 200) => NextResponse.json(v, { status, headers: { "Cache-Control": "private, no-store" } });
type Who = { user: string; side: Side; org: string; may: (p: string) => boolean };
/** Whose bell is it? An organiser's, or the one of NIGHTLIFEZ. */
async function who(request: Request): Promise<Who | Response> {
  const s = await getSessionFromRequest(request), q = new URL(request.url).searchParams; if (!s.user || s.user.status === "SUSPENDED") return json({ error: "Please log in." }, 401);
  if (q.get("side") === "team") { const a = await accessOf(s); return a ? { user: s.user.id, side: "TEAM", org: HOUSE_ORG_ID, may: (p) => a.boss || Boolean((a.can as Record<string, unknown>)[p]) } : json({ error: "This is not open for you." }, 403); }
  const seat = pickSeat(await seatsOf(s), q.get("org")); return seat ? { user: s.user.id, side: "ORG", org: seat.orgId, may: (p) => seat.powers.includes(p as Power) } : json({ error: "This is not open for you." }, 403);
}
export async function GET(request: Request) { try { const w = await who(request); return w instanceof Response ? w : json(await getBell(w.user, w.side, w.org, w.may)); } catch (e) { console.error("[bell]", e); return json({ error: "Please try again." }, 503); } }
export async function POST(request: Request) {
  try {
    const w = await who(request); if (w instanceof Response) return w; if (!(await checkSharedRateLimit(`bell:${w.user}`, 40, 60_000))) return json({ error: "Please wait a minute." }, 429);
    const b = (await request.json().catch(() => ({}))) as Record<string, unknown>; if (b.action === "seen") { await seenBell(w.user, w.side, b.id); return json({ ok: true }); } if (b.action === "save") return json({ settings: await saveBell(w.user, w.side, b.settings) }); return json({ error: "Unknown action." }, 400);
  } catch (e) { console.error("[bell]", e); return json({ error: "Please try again." }, 503); }
}
