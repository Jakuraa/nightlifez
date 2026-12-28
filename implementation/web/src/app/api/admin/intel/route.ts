import { NextResponse } from "next/server";
import { failed, gate, noStore } from "@/lib/admin/access";
import { answerMove, getView, HOUSE, savePlan, think } from "@/lib/intel/engine";
import { checkSharedRateLimit } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";
/** The business in one page: what is in control, what was decided, what waits. */
export async function GET(request: Request) {
  const g = await gate(request, { on: "intel" }); if ("response" in g) return g.response; const fresh = new URL(request.url).searchParams.get("fresh") === "1";
  if (!(await checkSharedRateLimit(`intel:${g.actor.id}`, 30, 60_000)) || (fresh && !(await checkSharedRateLimit("intel-fresh", 6, 600_000)))) return failed("Please wait a few minutes.", 429);
  // looking never starts a round with actions for somebody who may only look
  try { return NextResponse.json(g.show(await getView(HOUSE, fresh && g.access.boss)), { headers: noStore }); } catch (e) { console.error("[intel]", e); return failed("The numbers could not be read. Please try again.", 503); }
}
/** Money and powers of the autopilot: only a super admin. */
export async function POST(request: Request) {
  const b = (await request.json().catch(() => ({}))) as Record<string, unknown>, g = await gate(request, { on: "intel", level: "w", boss: true }); if ("response" in g) return g.response;
  if (!(await checkSharedRateLimit(`intel-w:${g.actor.id}`, 30, 60_000))) return failed("Please wait a minute.", 429);
  try {
    if (b.action === "intelPlan") { await savePlan(HOUSE, (b.plan ?? {}) as Record<string, unknown>, g.actor); await think(HOUSE); } else if (b.action === "intelMove") await answerMove(HOUSE, String(b.id ?? ""), String(b.what ?? ""), g.actor); else return failed("Unknown action.");
    return NextResponse.json({ ok: true }, { headers: noStore });
  } catch (e) { if (e instanceof Error && !(e as { code?: string }).code) return failed(e); console.error("[intel]", e); return failed("Please try again.", 503); }
}
