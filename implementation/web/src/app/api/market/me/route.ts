import { NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/authStore";
import { getMe, saveMe } from "@/lib/marketplace/me";
import { checkSharedRateLimit } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";
const no = { "Cache-Control": "private, no-store" }, fail = (e: unknown) => { if (e instanceof Error && !(e as { code?: string }).code) return NextResponse.json({ error: e.message }, { status: 400, headers: no }); console.error("[me]", e); return NextResponse.json({ error: "Please try again in a minute." }, { status: 503, headers: no }); };
/** The logged-in buyer: profile, tickets, open payments, requests, and whether he may switch to an organiser. */
export async function GET(request: Request) {
  const s = await getSessionFromRequest(request); if (!s.user || s.user.status === "SUSPENDED") return NextResponse.json({ error: "Please log in." }, { status: 401, headers: no });
  try { return NextResponse.json(await getMe(s), { headers: no }); } catch (e) { return fail(e); }
}
export async function POST(request: Request) {
  const s = await getSessionFromRequest(request); if (!s.user || s.user.status === "SUSPENDED") return NextResponse.json({ error: "Please log in." }, { status: 401, headers: no });
  if (!(await checkSharedRateLimit(`me:${s.user.id}`, 20, 60_000))) return NextResponse.json({ error: "Please wait a minute." }, { status: 429, headers: no });
  try { await saveMe(s, await request.json()); return NextResponse.json({ ok: true }, { headers: no }); } catch (e) { return fail(e); }
}
