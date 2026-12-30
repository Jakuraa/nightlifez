import { NextResponse } from "next/server";
import { failed, gate, noStore } from "@/lib/admin/access";
import { castDesk, inviteDesk, inviteSwitch, saveCast, stopCast } from "@/lib/marketplace/casts";

export const dynamic = "force-dynamic";
const bad = (e: unknown) => { if (e instanceof Error && !(e as { code?: string }).code) return failed(e); console.error("[reach]", e); return failed("Please try again.", 503); };
/** Messages to the guests: on the phone at a set time, and one invitation in WhatsApp. */
export async function GET(request: Request) { const g = await gate(request, { on: "reach" }); if ("response" in g) return g.response; try { const [push, wa] = await Promise.all([castDesk(), inviteDesk()]); return NextResponse.json({ push, wa }, { headers: noStore }); } catch (e) { return bad(e); } }
export async function POST(request: Request) {
  const g = await gate(request, { on: "reach", level: "w" }); if ("response" in g) return g.response; const b = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  try { switch (b.action) { case "plan": return NextResponse.json({ id: await saveCast(b, g.actor) }, { headers: noStore }); case "stop": await stopCast(String(b.id ?? ""), g.actor); break; case "invite": return NextResponse.json({ sent: await inviteSwitch(b.on === true, g.actor) }, { headers: noStore }); default: return failed("Unknown action."); } return NextResponse.json({ ok: true }, { headers: noStore }); } catch (e) { return bad(e); }
}
