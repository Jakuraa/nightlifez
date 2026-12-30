import { NextResponse } from "next/server";
import { failed, gate, noStore } from "@/lib/admin/access";
import { listPeople, savePerson, setPerson } from "@/lib/admin/people";
import { checkSharedRateLimit } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";
/** Who may open the admin page, and how much of it. Looking needs the team page, changing needs a super admin. */
export async function GET(request: Request) {
  const g = await gate(request, { on: "team" }); if ("response" in g) return g.response;
  try { return NextResponse.json(g.show({ people: await listPeople(g.actor.id), boss: g.access.boss, main: g.access.main }), { headers: noStore }); } catch (e) { console.error("[people]", e); return failed("The list could not be read. Please try again.", 503); }
}
export async function POST(request: Request) {
  const g = await gate(request, { boss: true }); if ("response" in g) return g.response;
  if (!(await checkSharedRateLimit(`people:${g.actor.id}`, 40, 60_000))) return failed("Please wait a minute.", 429);
  try {
    const b = (await request.json()) as Record<string, unknown>, by = { actor: g.actor, main: g.access.main };
    if (b.action === "save") return NextResponse.json({ id: await savePerson(b, by) }, { headers: noStore });
    await setPerson(String(b.id ?? ""), String(b.action ?? ""), by); return NextResponse.json({ ok: true }, { headers: noStore });
  } catch (e) { return failed(e); }
}
