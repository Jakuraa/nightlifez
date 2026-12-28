import { NextResponse } from "next/server";
import { failed, gate, noStore } from "@/lib/admin/access";
import { desk, manage, reportedChat } from "@/lib/crew/crew";

export const dynamic = "force-dynamic";
/** Crew for the super admin: numbers, people on hold, and the chat of a crew somebody reported. Phone numbers are not part of it. */
export async function GET(request: Request) {
  const g = await gate(request, { on: "reports" }); if ("response" in g) return g.response;
  try { const id = new URL(request.url).searchParams.get("chat"); return NextResponse.json(id ? { chat: await reportedChat(id.slice(0, 40), g.actor) } : await desk(), { headers: noStore }); }
  catch (e) { if (e instanceof Error && !(e as { code?: string }).code) return failed(e); console.error("[crew desk]", e); return failed("Please try again.", 503); }
}
export async function POST(request: Request) {
  const b = (await request.json().catch(() => ({}))) as Record<string, unknown>, g = await gate(request, b.action === "crewSwitch" ? { boss: true } : { on: "reports", level: "w" }); if ("response" in g) return g.response;
  try { await manage(b, g.actor); return NextResponse.json({ ok: true }, { headers: noStore }); } catch (e) { if (e instanceof Error && !(e as { code?: string }).code) return failed(e); console.error("[crew desk]", e); return failed("Please try again.", 503); }
}
