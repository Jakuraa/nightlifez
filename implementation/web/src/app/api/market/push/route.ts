import { NextResponse } from "next/server";
import { accessOf } from "@/lib/admin/people";
import { getSessionFromRequest } from "@/lib/authStore";
import { dropSub, publicKey, pushTo, saveSub } from "@/lib/marketplace/push";
import { mateNews } from "@/lib/mates/mates";
import { castFor } from "@/lib/marketplace/casts";
import { latest } from "@/lib/marketplace/bell";
import { news } from "@/lib/marketplace/reports";
import { checkSharedRateLimit, getTrustedClientIp } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";
const no = { "Cache-Control": "private, no-store" }, json = (v: unknown, status = 200) => NextResponse.json(v, { status, headers: no });
/** Notifications on the phone: the key for the browser, and the text after a knock. A phone without a login gets only messages for everybody. */
export async function GET(request: Request) {
  const s = await getSessionFromRequest(request), on = Boolean(s.user && s.user.status !== "SUSPENDED");
  try {
    if (new URL(request.url).searchParams.get("news") !== null) { if (!(await checkSharedRateLimit(`push-news:${getTrustedClientIp(request)}`, 60, 60_000))) return json({ news: null }, 429); const cast = await castFor(request.headers.get("x-nlz-phone") ?? ""); if (cast || !on) return json({ news: cast }); const a = await accessOf(s); return json({ news: (await mateNews(s.user!.id, 2)) ?? (await latest(s)) ?? await news(s.user!.id, Boolean(a?.can.reports)) ?? await mateNews(s.user!.id, 60) }); }
    return json({ key: await publicKey() });
  } catch (e) { console.error("[push]", e); return json({ error: "Notifications are not ready right now." }, 503); }
}
export async function POST(request: Request) {
  const s = await getSessionFromRequest(request), on = Boolean(s.user && s.user.status !== "SUSPENDED"); if (s.user && !on) return json({ error: "Please log in." }, 401);
  if (!(await checkSharedRateLimit(on ? `push:${s.user!.id}` : `push-guest:${getTrustedClientIp(request)}`, 15, 60_000))) return json({ error: "Please wait a minute." }, 429);
  try {
    const b = (await request.json()) as Record<string, unknown>, team = b.kind === "TEAM"; if (!on && (team || b.action)) return json({ error: "Please log in." }, 401); if (team && !(await accessOf(s))?.can) return json({ error: "This is not open for you." }, 403);
    if (b.action === "off") { await dropSub(s.user!.id, b.endpoint); return json({ ok: true }); }
    if (b.action === "test") return json({ sent: await pushTo(team ? "TEAM" : "USER", [s.user!.id]) });
    await saveSub(on ? s.user!.id : null, team ? "TEAM" : "USER", b.endpoint, String(b.device ?? "")); return json({ ok: true });
  } catch (e) { return json({ error: e instanceof Error && !(e as { code?: string }).code ? e.message : "Please try again." }, 400); }
}
