import { NextResponse } from "next/server";
import { askState, askToJoin } from "@/lib/marketplace/requests";
import { checkSharedRateLimit, getTrustedClientIp } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";
const no = { "Cache-Control": "no-store" };
/** A guest asks to join an event where the organiser approves everybody, and reads the answer with his own key. */
export async function POST(request: Request) {
  try {
    const b = (await request.json()) as Record<string, unknown>, ip = getTrustedClientIp(request);
    if (typeof b.token === "string") {
      if (!(await checkSharedRateLimit(`ask-read:${ip}`, 60, 60_000))) return NextResponse.json({ error: "Please wait a minute." }, { status: 429, headers: no });
      const s = await askState(b.token); return s ? NextResponse.json(s, { headers: no }) : NextResponse.json({ error: "This request is gone." }, { status: 404, headers: no });
    }
    if (!(await checkSharedRateLimit(`ask:${ip}`, 6, 60_000))) return NextResponse.json({ error: "Too many tries. Please wait a minute." }, { status: 429, headers: no });
    const r = await askToJoin(String(b.slug ?? "").slice(0, 100), b); return NextResponse.json(r, { status: "error" in r ? 409 : 200, headers: no });
  } catch (e) { console.error("[ask]", e); return NextResponse.json({ error: "Please try again in a minute." }, { status: 503, headers: no }); }
}
