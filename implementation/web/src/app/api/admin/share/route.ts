import { NextResponse } from "next/server";
import { recordAuditLog } from "@/lib/authStore";
import { failed, gate, noStore } from "@/lib/admin/access";
import { callBot } from "@/lib/marketplace/bridge";

export const dynamic = "force-dynamic";
export interface ShareLink { id: string; key: string; name: string; kind: "investor" | "team"; made: number; until: number | null; last: number; opens: number; off: boolean }
/** Private links for investors and the team. Only somebody who may give powers can make, see or close them. */
export async function GET(request: Request) {
  const a = await gate(request, { on: "team" }); if ("response" in a) return a.response;
  try { const links = await callBot<ShareLink[]>("__share", "links"); return NextResponse.json({ links: a.access.can.team === "w" ? links : links.map((l) => ({ ...l, key: "" })) }, { headers: noStore }); } catch (e) { console.error("[share]", e); return failed("The links could not be read. Please try again.", 503); }
}
export async function POST(request: Request) {
  const a = await gate(request, { on: "team", level: "w" }); if ("response" in a) return a.response;
  try {
    const b = (await request.json()) as Record<string, string>, note = (action: string, name: string) => recordAuditLog({ actorUserId: a.actor.id, actorEmail: a.actor.email, actorRole: a.actor.role, action, targetType: "private_link", targetId: name });
    if (b.action === "new") {
      const name = String(b.name ?? "").trim().slice(0, 40), days = Number(b.days) || 0; if (name.length < 2) return failed("Write who gets this link."); if (!["investor", "team"].includes(b.kind ?? "") || ![0, 7, 30, 90].includes(days)) return failed("Choose who it is for.");
      const r = await callBot<ShareLink | { error: string }>("__share", "linkNew", { name, kind: b.kind, days }); if ("error" in r) return failed(r.error); await note(b.kind === "investor" ? "LINK_INVESTOR" : "LINK_TEAM", name); return NextResponse.json({ link: r }, { headers: noStore });
    }
    if (!/^[a-z0-9]{6}$/.test(b.id ?? "") || !["close", "open", "delete"].includes(b.action ?? "")) return failed("Unknown link.");
    const r = await callBot<ShareLink | { ok: true } | { error: string }>("__share", "linkSet", b.id, b.action); if ("error" in r) return failed(r.error); await note(`LINK_${b.action!.toUpperCase()}`, "name" in r ? r.name : b.id!); return NextResponse.json({ ok: true }, { headers: noStore });
  } catch (e) { console.error("[share]", e); return failed("Please try again.", 503); }
}
