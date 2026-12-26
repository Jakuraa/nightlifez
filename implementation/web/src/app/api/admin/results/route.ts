import { NextResponse } from "next/server";
import { recordAuditLog } from "@/lib/authStore";
import { allow, failed, noStore, viewer } from "@/lib/admin/access";
import { COST_KINDS, getResults, type Cost } from "@/lib/admin/results";
import { asPeriod } from "@/lib/insights/service";
import { callBot } from "@/lib/marketplace/bridge";

export const dynamic = "force-dynamic";
/** Money in and money out, for the owner and his investors. */
export async function GET(request: Request) {
  const a = await viewer(request, "results"); if ("response" in a) return a.response;
  try { return NextResponse.json(await getResults(asPeriod(new URL(request.url).searchParams.get("period"))), { headers: noStore }); }
  catch (e) { console.error("[results]", e); return failed("The results could not be read. Please try again.", 503); }
}
/** The owner types in a cost, ends a monthly one, or takes one away. */
export async function POST(request: Request) {
  const a = await allow(request, "platform:settlements:operate", "platform:roles:manage"); if ("response" in a) return a.response;
  try {
    const b = (await request.json()) as Record<string, string>, note = (action: string, id: string, afterJson?: Record<string, unknown>) => recordAuditLog({ actorUserId: a.actor.id, actorEmail: a.actor.email, actorRole: a.actor.role, action, targetType: "cost", targetId: id, ...(afterJson ? { afterJson } : {}) });
    if (b.action === "add") {
      const amount = Math.round(Number(b.amount) * 100) / 100, what = String(b.what ?? "").trim().slice(0, 60), day = String(b.day ?? "");
      if (!what) return failed("Write what you paid for."); if (!(amount > 0 && amount < 1e8)) return failed("Write the amount in rupees."); if (!/^20\d\d-\d\d-\d\d$/.test(day) || Number.isNaN(Date.parse(day))) return failed("Choose the day."); if (!COST_KINDS.includes(b.kind ?? "")) return failed("Choose the kind.");
      const r = await callBot<Cost[] | { error: string }>("__share", "costSet", { day, what, kind: b.kind, amount, monthly: b.monthly === "yes" }); if ("error" in r) return failed(r.error); await note("COST_ADDED", what, { amount, day }); return NextResponse.json({ ok: true }, { headers: noStore });
    }
    if (!/^[a-z0-9]{6,12}$/.test(b.id ?? "")) return failed("Unknown cost.");
    if (b.action === "end") { await callBot("__share", "costEnd", b.id, new Date(Date.now() + 330 * 6e4).toISOString().slice(0, 10)); await note("COST_ENDED", b.id!); return NextResponse.json({ ok: true }, { headers: noStore }); }
    if (b.action === "delete") { await callBot("__share", "costSet", { del: b.id }); await note("COST_DELETED", b.id!); return NextResponse.json({ ok: true }, { headers: noStore }); }
    return failed("Unknown action.");
  } catch (e) { console.error("[results]", e); return failed("Please try again.", 503); }
}
