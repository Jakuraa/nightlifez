import { NextResponse } from "next/server";
import { failed, gate, noStore } from "@/lib/admin/access";
import { answer, countOpen, listReports, scanAll, shotOf, shotType } from "@/lib/marketplace/reports";
import { checkSharedRateLimit } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";
/** What guests and organisers told us, refused listings, and errors on the pages. */
export async function GET(request: Request) {
  const g = await gate(request, { on: "reports" }); if ("response" in g) return g.response;
  try {
    const q = new URL(request.url).searchParams, id = q.get("shot");
    if (id) { const b = await shotOf(id); return b ? new Response(new Uint8Array(b), { headers: { "Content-Type": shotType(b), "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; sandbox", "Cache-Control": "private, no-store" } }) : failed("No photo.", 404); }
    return NextResponse.json(q.get("count") !== null ? await countOpen() : g.show(await listReports()), { headers: noStore });
  } catch (e) { console.error("[reports]", e); return failed("The reports could not be read. Please try again.", 503); }
}
export async function POST(request: Request) {
  const g = await gate(request, { on: "reports", level: "w" }); if ("response" in g) return g.response;
  if (!(await checkSharedRateLimit(`reports:${g.actor.id}`, 60, 60_000))) return failed("Please wait a minute.", 429);
  try {
    const b = (await request.json()) as Record<string, unknown>;
    if (b.action === "scan") return NextResponse.json(await scanAll(), { headers: noStore });
    return NextResponse.json(await answer(String(b.id ?? ""), b, g.actor, g.session.user!.fullName), { headers: noStore });
  } catch (e) { if (e instanceof Error && !(e as { code?: string }).code) return failed(e); console.error("[reports]", e); return failed("Please try again.", 503); }
}
