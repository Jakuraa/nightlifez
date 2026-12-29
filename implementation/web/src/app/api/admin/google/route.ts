import { NextResponse } from "next/server";
import { failed, gate, noStore } from "@/lib/admin/access";
import { getGoogle, saveGoogle } from "@/lib/admin/google";
import { checkSharedRateLimit } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";
/** Google Analytics and Search Console. The keys go in once, are stored sealed, and never come out again. */
export async function GET(request: Request) {
  const g = await gate(request, { on: "behaviour" }); if ("response" in g) return g.response; if (!(await checkSharedRateLimit(`google:${g.actor.id}`, 20, 60_000))) return failed("Please wait a minute.", 429);
  try { return NextResponse.json(await getGoogle(new URL(request.url).searchParams.get("fresh") === "1"), { headers: noStore }); } catch (e) { console.error("[google]", e instanceof Error ? e.message : e); return failed("Google could not be read. Please try again.", 503); }
}
export async function POST(request: Request) {
  const g = await gate(request, { main: true }); if ("response" in g) return g.response; if (!(await checkSharedRateLimit(`google-w:${g.actor.id}`, 10, 60_000))) return failed("Please wait a minute.", 429);
  const b = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  try { if (b.action !== "key" && b.action !== "sales") return failed("Unknown action."); await saveGoogle(b.value, b.action, g.actor); return NextResponse.json({ ok: true }, { headers: noStore }); }
  catch (e) { if (e instanceof Error && !(e as { code?: string }).code) return failed(e); console.error("[google]", e instanceof Error ? e.message : "error"); return failed("Please try again.", 503); }
}
