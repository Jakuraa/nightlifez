import { NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/authStore";
import { freePlace, joinWait, waits } from "@/lib/marketplace/waits";
import { answer, block, chat, follow, forgetMe, going, leave, lounge, loungeSay, loungeVote, mine, near, photoOf, picks, saveLook, savePerson, sayHi, suggestNight, tap, team, whoGoes, write } from "@/lib/mates/mates";
import { checkSharedRateLimit, getTrustedClientIp } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";
const json = (v: unknown, status = 200) => NextResponse.json(v, { status, headers: { "Cache-Control": "private, no-store" } });
const fail = (e: unknown) => { if (e instanceof Error && !(e as { code?: string }).code) return json({ error: e.message }, 400); console.error("[mates]", e); return json({ error: "Please try again in a minute." }, 503); };
const CHAT = /^mc_[0-9a-f]{12}$/, PID = /^mp_[0-9a-f]{16}$/, SLUG = /^[a-z0-9-]{3,120}$/, slug = (v: unknown) => { const s = String(v ?? ""); return SLUG.test(s) ? s : ""; };
export async function GET(request: Request) {
  try {
    const q = new URL(request.url).searchParams, s = await getSessionFromRequest(request), on = Boolean(s.user && s.user.status !== "SUSPENDED" && s.user.phoneVerifiedAt), who = on ? s : null;
    if (!(await checkSharedRateLimit(`mates-read:${on ? s.user!.id : getTrustedClientIp(request)}`, on ? 150 : 240, 60_000))) return json({ error: "Please wait a minute." }, 429);
    if (q.get("events")) return json({ events: await picks() }); if (q.get("who")) return json(await whoGoes(who, slug(q.get("who")))); if (q.get("lounge")) return json(await lounge(who, String(q.get("lounge"))));
    if (!on) return json({ error: "Please log in." }, 401); if (q.get("near")) return json({ people: await near(s) });
    const c = q.get("c"); if (c) { const v = CHAT.test(c) ? await chat(s, c) : null; return v ? json(v) : json({ error: "This chat is closed." }, 404); }
    const p = q.get("photo"); if (p) { const f = PID.test(p) ? await photoOf(s, p) : null; return f ? new NextResponse(new Uint8Array(f.bytes), { headers: { "Content-Type": f.type, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Content-Disposition": "inline" } }) : json({ error: "No photo." }, 404); }
    const w = q.get("wait"); if (w) return json({ on: slug(w) ? await waits(s, w) : false }); return json(await mine(s));
  } catch (e) { return fail(e); }
}
export async function POST(request: Request) {
  try {
    if ((request.headers.get("content-type") ?? "").startsWith("multipart/") && Number(request.headers.get("content-length") ?? 0) > 200_000) return json({ error: "Please try another photo." }, 413);
    const s = await getSessionFromRequest(request), on = Boolean(s.user && s.user.status !== "SUSPENDED" && s.user.phoneVerifiedAt), form = (request.headers.get("content-type") ?? "").startsWith("multipart/"), b = form ? {} as Record<string, unknown> : ((await request.json().catch(() => ({}))) as Record<string, unknown>);
    // the first tap needs no login: it only counts
    if (b.action === "tap") return (await checkSharedRateLimit(`mates-tap:${getTrustedClientIp(request)}`, 20, 60_000)) ? json({ n: slug(b.e) ? await tap(slug(b.e)) : 0 }) : json({ n: 0 });
    if (!on) return json({ error: "Please log in." }, 401); const id = s.user!.id; if (!(await checkSharedRateLimit(`mates:${id}`, 60, 60_000))) return json({ error: "Please wait a minute." }, 429);
    if (form) { const f = (await request.formData()).get("photo"); if (!(f instanceof File)) return json({ error: "Please choose a photo." }, 400); await saveLook(s, {}, Buffer.from(await f.arrayBuffer())); return json({ ok: true }); }
    const c = String(b.c ?? ""); if (c && !CHAT.test(c)) return json({ error: "This chat is closed." }, 404); const talk = () => checkSharedRateLimit(`mates-write:${id}`, 15, 60_000), slow = () => json({ error: "Slow down a little 🙂" }, 429);
    switch (b.action) {
      case "person": await savePerson(s, b); break;
      case "look": await saveLook(s, b, null); break;
      case "forget": await forgetMe(s); break;
      case "going": await going(s, slug(b.e), b.on !== false, b.note); break;
      case "follow": await follow(s, b.pid, b.on !== false); break;
      case "hi": if (!(await talk())) return slow(); return json({ id: await sayHi(s, b.pid, b.text, slug(b.e)) });
      case "team": return json({ id: await team(s, slug(b.e), b.pids) });
      case "answer": await answer(s, c, b.yes === true); break;
      case "write": if (!(await talk())) return slow(); await write(s, c, b.text); break;
      case "night": if (!(await talk())) return slow(); await suggestNight(s, c, slug(b.e)); break;
      case "leave": await leave(s, c); break;
      case "block": if (!(await checkSharedRateLimit(`mates-block:${id}`, 10, 600_000))) return json({ error: "Please wait some minutes." }, 429); await block(s, b.pid, b.report, c); break;
      case "say": if (!(await checkSharedRateLimit(`mates-lounge:${id}`, 6, 60_000))) return slow(); await loungeSay(s, String(b.city ?? ""), b.text); break;
      case "vote": await loungeVote(s, String(b.city ?? ""), b.round, b.n); break;
      case "wait": return json({ on: await joinWait(s, slug(b.e), b.on !== false) });
      case "cantCome": await freePlace(s, String(b.code ?? "").slice(0, 40)); break;
      default: return json({ error: "Unknown action." }, 400);
    }
    return json({ ok: true });
  } catch (e) { return fail(e); }
}
