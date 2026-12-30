import { NextResponse } from "next/server";
import { failed, gate, noStore } from "@/lib/admin/access";
import { cleanDb, getNeon } from "@/lib/admin/neon";
import { getCloud, getTech, saveKey } from "@/lib/admin/tech";
import { checkSharedRateLimit } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";
/** Servers, load, errors and database. With part=cloud: everything that Cloudflare says about the account. */
export async function GET(request: Request) {
  const g = await gate(request, { on: "tech" }); if ("response" in g) return g.response;
  const q = new URL(request.url).searchParams, d = Number(q.get("days")); if (!(await checkSharedRateLimit(`tech:${g.actor.id}`, 40, 60_000))) return failed("Please wait a minute.", 429);
  try { return NextResponse.json(g.show(q.get("part") === "cloud" ? await getCloud() : q.get("part") === "db" ? await getNeon() : await getTech([1, 7, 30].includes(d) ? d : 1)), { headers: noStore }); } catch (e) { console.error("[tech]", e); return failed("The servers could not be read. Please try again.", 503); }
}
export async function POST(request: Request) {
  const b = (await request.json().catch(() => ({}))) as Record<string, unknown>, g = await gate(request, b.action === "key" ? { main: true } : { on: "tech", level: "w" }); if ("response" in g) return g.response;
  if (!(await checkSharedRateLimit(`tech-w:${g.actor.id}`, 12, 60_000))) return failed("Please wait a minute.", 429);
  try {
    if (b.action === "key") await saveKey(b.key, g.actor); else if (b.action === "fresh") await getCloud(true); else if (b.action === "clean") return NextResponse.json({ ok: true, clean: await cleanDb() }, { headers: noStore }); else return failed("Unknown action.");
    return NextResponse.json({ ok: true }, { headers: noStore });
  } catch (e) { if (e instanceof Error && !(e as { code?: string }).code) return failed(e); console.error("[tech]", e); return failed("Please try again.", 503); }
}
