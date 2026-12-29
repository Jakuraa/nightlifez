import { NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/authStore";
import { EVENT_CITY_NAMES } from "@/lib/cityNames";
import { freePlace, joinWait, waits } from "@/lib/marketplace/waits";
import { answer, answerPay, block, chat, follow, forgetMe, giveMine, going, leave, mine, photoOf, saveLook, savePerson, sayHi, setPay, suggestNight, tap, team, write } from "@/lib/mates/mates";
import { addNote, circle, circles, circleSay, fit, heart, joinCircle, joinMine, nights, nightTalk, noteAct, people, pickList, profilePage, tick } from "@/lib/mates/social";
import { endPlan, invite, joinPlan, plans, savePlan } from "@/lib/mates/plans";
import { CIRCLE } from "@/lib/mates/words";
import { checkSharedRateLimit, getTrustedClientIp } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";
const json = (v: unknown, status = 200) => NextResponse.json(v, { status, headers: { "Cache-Control": "private, no-store" } });
const fail = (e: unknown) => { if (e instanceof Error && !(e as { code?: string }).code) return json({ error: e.message }, 400); console.error("[mates]", e); return json({ error: "Please try again in a minute." }, 503); };
const CHAT = /^mc_[0-9a-f]{12}$/, PID = /^mp_[0-9a-f]{16}$/, PLAN = /^pl_[0-9a-f]{16}$/, SLUG = /^[a-z0-9-]{3,120}$/, slug = (v: unknown) => { const s = String(v ?? ""); return SLUG.test(s) ? s : ""; }, town = (v: unknown) => { const s = String(v ?? ""); return s in EVENT_CITY_NAMES ? s : ""; };
/** Open chats ask every few seconds and photos come in a bunch. Counting those in the database would cost more than the answer, so each server counts for itself. */
const near = new Map<string, { n: number; till: number }>();
function quick(key: string, max: number): boolean { const now = Date.now(), b = near.get(key); if (!b || b.till < now) { if (near.size > 5000) near.clear(); near.set(key, { n: 1, till: now + 60_000 }); return true; } return ++b.n <= max; }
export async function GET(request: Request) {
  try {
    const q = new URL(request.url).searchParams, room = q.get("tick"), p = q.get("photo"), ip = getTrustedClientIp(request); if ((room || p) && !quick(ip, 900)) return json({ error: "Please wait a minute." }, 429);
    const s = await getSessionFromRequest(request), on = Boolean(s.user && s.user.status !== "SUSPENDED" && s.user.phoneVerifiedAt), who = on ? s : null, id = on ? s.user!.id : ip;
    if (room) { if (!quick(`t:${id}`, 120)) return json({ error: "Please wait a minute." }, 429); const t = CHAT.test(room) || CIRCLE.test(room) ? await tick(who, room, Math.min(Number.MAX_SAFE_INTEGER, Math.max(0, Math.floor(Number(q.get("after")) || 0)))) : null; return t ? json(t) : json({ error: "This chat is closed." }, 404); }
    if (p) { const f = on && PID.test(p) && quick(`p:${id}`, 400) ? await photoOf(s, p) : null; return f ? new NextResponse(new Uint8Array(f.bytes), { headers: { "Content-Type": f.type, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Content-Disposition": "inline" } }) : json({ error: "No photo." }, 404); }
    if (!(await checkSharedRateLimit(`mates-read:${id}`, on ? 150 : 240, 60_000))) return json({ error: "Please wait a minute." }, 429);
    if (q.get("events")) return json({ events: await pickList() }); if (q.get("talk")) return json(await nightTalk(who, slug(q.get("talk")))); if (q.get("nights")) return json(await nights(who, town(q.get("nights")))); if (q.get("circles")) return json({ circles: await circles(who, town(q.get("circles"))) });
    if (q.get("plans") !== null) return json({ plans: await plans(who, { city: town(q.get("plans")), slug: slug(q.get("e")) }) });
    const r = q.get("circle"); if (r) { const v = CIRCLE.test(r) ? await circle(who, r) : null; return v ? json(v) : json({ error: "This circle is gone." }, 404); }
    if (!on) return json({ error: "Please log in." }, 401); if (q.get("people")) return json({ people: await people(s, { only: String(q.get("people")) }) });
    const pid = q.get("p"); if (pid) { const v = PID.test(pid) ? await profilePage(s, pid) : null; return v ? json(v) : json({ error: "This person is gone." }, 404); }
    const c = q.get("c"); if (c) { const v = CHAT.test(c) ? await chat(s, c) : null; return v ? json(v) : json({ error: "This chat is closed." }, 404); }
    const f = q.get("fit"); if (f) return CHAT.test(f) ? json(await fit(s, f)) : json({ error: "This chat is closed." }, 404);
    const w = q.get("wait"); if (w) return json({ on: slug(w) ? await waits(s, w) : false }); return json(await mine(s));
  } catch (e) { return fail(e); }
}
export async function POST(request: Request) {
  try {
    const form = (request.headers.get("content-type") ?? "").startsWith("multipart/"); if (form && Number(request.headers.get("content-length") ?? 0) > 200_000) return json({ error: "Please try another photo." }, 413);
    const s = await getSessionFromRequest(request), on = Boolean(s.user && s.user.status !== "SUSPENDED" && s.user.phoneVerifiedAt), b = form ? {} as Record<string, unknown> : ((await request.json().catch(() => ({}))) as Record<string, unknown>);
    if (b.action === "tap") return (await checkSharedRateLimit(`mates-tap:${getTrustedClientIp(request)}`, 20, 60_000)) ? json({ n: slug(b.e) ? await tap(slug(b.e)) : 0 }) : json({ n: 0 }); // only counts, so it needs no login
    if (!on) return json({ error: "Please log in." }, 401); const id = s.user!.id; if (!(await checkSharedRateLimit(`mates:${id}`, 60, 60_000))) return json({ error: "Please wait a minute." }, 429);
    if (form) { const f = (await request.formData()).get("photo"); if (!(f instanceof File)) return json({ error: "Please choose a photo." }, 400); await saveLook(s, {}, Buffer.from(await f.arrayBuffer())); return json({ ok: true }); }
    const c = String(b.c ?? ""); if (c && !CHAT.test(c)) return json({ error: "This chat is closed." }, 404); const talk = () => checkSharedRateLimit(`mates-write:${id}`, 25, 60_000), slow = () => json({ error: "Slow down a little 🙂" }, 429), kind = b.kind === "PERSON" ? "PERSON" : "NIGHT", ref = kind === "PERSON" ? (PID.test(String(b.ref)) ? String(b.ref) : "") : slug(b.ref);
    switch (b.action) {
      case "person": await savePerson(s, b); break;
      case "look": await saveLook(s, b, null); if (b.interests !== undefined) await joinMine(s); break;
      case "forget": await forgetMe(s); break;
      case "going": await going(s, slug(b.e), b.on !== false, b.note); break;
      case "follow": await follow(s, b.pid, b.on !== false); break;
      case "heart": return json({ ok: true, ...(await heart(s, kind, ref, b.on !== false) ?? {}) });
      case "plan": if (!(await talk())) return slow(); return json({ id: await savePlan(s, b) });
      case "planEnd": await endPlan(s, String(b.id ?? "")); break;
      case "planJoin": if (!(await talk())) return slow(); return PLAN.test(String(b.id)) ? json({ id: await joinPlan(s, String(b.id)) }) : json({ error: "This plan is closed." }, 404);
      case "invite": if (!(await talk())) return slow(); return PID.test(String(b.pid)) ? json({ id: await invite(s, String(b.pid), slug(b.e), b.pay) }) : json({ error: "This person is gone." }, 404);
      case "pay": await setPay(s, c, b.pay); break;
      case "payYes": await answerPay(s, c, b.yes === true); break;
      case "give": await giveMine(s, c); break;
      case "note": if (!(await talk())) return slow(); await addNote(s, kind, ref, b.text); break;
      case "noteAct": await noteAct(s, Number(b.id) || 0, String(b.act)); break;
      case "join": await joinCircle(s, String(b.r ?? ""), b.on !== false); break;
      case "say": if (!(await checkSharedRateLimit(`mates-circle:${id}`, 10, 60_000))) return slow(); return json(await circleSay(s, String(b.r ?? ""), b.text));
      case "hi": if (!(await talk())) return slow(); return json({ id: await sayHi(s, b.pid, b.text, slug(b.e)) });
      case "team": return json({ id: await team(s, slug(b.e), b.pids) });
      case "answer": await answer(s, c, b.yes === true); break;
      case "write": if (!(await talk())) return slow(); return json(await write(s, c, b.text));
      case "night": if (!(await talk())) return slow(); await suggestNight(s, c, slug(b.e)); break;
      case "leave": await leave(s, c); break;
      case "block": if (!(await checkSharedRateLimit(`mates-block:${id}`, 10, 600_000))) return json({ error: "Please wait some minutes." }, 429); await block(s, b.pid, b.report, c); break;
      case "wait": return json({ on: await joinWait(s, slug(b.e), b.on !== false) });
      case "cantCome": await freePlace(s, String(b.code ?? "").slice(0, 40)); break;
      default: return json({ error: "Unknown action." }, 400);
    }
    return json({ ok: true });
  } catch (e) { return fail(e); }
}
