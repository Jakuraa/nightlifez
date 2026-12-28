import { NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/authStore";
import { answerDaily, block, crewPicks, forgetMe, leave, myCrew, openCrews, photoOf, room, saveLook, savePerson, sit, startCrew, vote, write } from "@/lib/crew/crew";
import { cleanQuiz } from "@/lib/crew/play";
import { freePlace, joinWait, waits } from "@/lib/marketplace/waits";
import { checkSharedRateLimit, getTrustedClientIp } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";
const json = (v: unknown, status = 200) => NextResponse.json(v, { status, headers: { "Cache-Control": "private, no-store" } });
const fail = (e: unknown) => { if (e instanceof Error && !(e as { code?: string }).code) return json({ error: e.message }, 400); console.error("[crew]", e); return json({ error: "Please try again in a minute." }, 503); };
const CREW = /^cw_[0-9a-f]{12}$/, SEAT = /^st_[0-9a-f]{16}$/, SLUG = /^[a-z0-9-]{3,120}$/;
const quizOf = (q: string | null) => { try { return q && q.length < 400 ? cleanQuiz(JSON.parse(q)) : null; } catch { return null; } };
/** ?me=1 my place, ?open=1 crews with a free seat, ?c= one crew, ?photo= a small photo, ?wait= do I wait for this event */
export async function GET(request: Request) {
  try {
    const q = new URL(request.url).searchParams, s = await getSessionFromRequest(request), on = Boolean(s.user && s.user.status !== "SUSPENDED" && s.user.phoneVerifiedAt), ip = getTrustedClientIp(request);
    if (!(await checkSharedRateLimit(`crew-read:${on ? s.user!.id : ip}`, 120, 60_000))) return json({ error: "Please wait a minute." }, 429);
    if (q.get("open")) { const slug = q.get("e"); if (slug && !SLUG.test(slug)) return json({ crews: [] }); return json({ crews: await openCrews(on ? s : null, { slug: slug || undefined, quiz: quizOf(q.get("quiz")) }) }); }
    if (q.get("events")) return json({ events: await crewPicks() });
    const c = q.get("c"); if (c) { const r = CREW.test(c) ? await room(on ? s : null, c, quizOf(q.get("quiz"))) : null; return r ? json(r) : json({ error: "This crew is gone." }, 404); }
    if (!on) return json({ error: "Please log in." }, 401);
    const p = q.get("photo"); if (p) { const f = SEAT.test(p) ? await photoOf(s, p) : null; return f ? new NextResponse(new Uint8Array(f.bytes), { headers: { "Content-Type": f.type, "Cache-Control": "private, max-age=600", "X-Content-Type-Options": "nosniff", "Content-Disposition": "inline" } }) : json({ error: "No photo." }, 404); }
    const w = q.get("wait"); if (w) return json({ on: SLUG.test(w) ? await waits(s, w) : false });
    return json(await myCrew(s));
  } catch (e) { return fail(e); }
}
export async function POST(request: Request) {
  try {
    const s = await getSessionFromRequest(request); if (!s.user || s.user.status === "SUSPENDED" || !s.user.phoneVerifiedAt) return json({ error: "Please log in." }, 401); const id = s.user.id;
    if (!(await checkSharedRateLimit(`crew:${id}`, 40, 60_000))) return json({ error: "Please wait a minute." }, 429);
    if ((request.headers.get("content-type") ?? "").startsWith("multipart/")) { if (Number(request.headers.get("content-length") ?? 0) > 200_000) return json({ error: "Please try another photo." }, 413); const f = (await request.formData()).get("photo"); if (!(f instanceof File)) return json({ error: "Please choose a photo." }, 400); await saveLook(s, {}, Buffer.from(await f.arrayBuffer())); return json({ ok: true }); }
    const b = (await request.json().catch(() => ({}))) as Record<string, unknown>, c = String(b.c ?? ""); if (c && !CREW.test(c)) return json({ error: "This crew is gone." }, 404);
    switch (b.action) {
      case "person": await savePerson(s, b); break;
      case "look": await saveLook(s, b, null); break;
      case "forget": await forgetMe(s); break;
      case "start": return json({ id: await startCrew(s, String(b.e ?? "").slice(0, 120), b.who) });
      case "sit": await sit(s, c); break;
      case "leave": await leave(s, c); break;
      case "answer": await answerDaily(s, c, b.n); break;
      case "write": if (!(await checkSharedRateLimit(`crew-write:${id}`, 12, 60_000))) return json({ error: "Slow down a little 🙂" }, 429); await write(s, c, b.text); break;
      case "vote": return json(await vote(s, c, b.sid, b.yes));
      case "block": if (!(await checkSharedRateLimit(`crew-block:${id}`, 10, 600_000))) return json({ error: "Please wait some minutes." }, 429); await block(s, c, b.sid, b.report); break;
      case "wait": return json({ on: await joinWait(s, String(b.e ?? "").slice(0, 120), b.on !== false) });
      case "cantCome": await freePlace(s, String(b.code ?? "").slice(0, 40)); break;
      default: return json({ error: "Unknown action." }, 400);
    }
    return json({ ok: true });
  } catch (e) { return fail(e); }
}
