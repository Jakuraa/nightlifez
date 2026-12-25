import { cleanSource } from "@/lib/insights/ads";
import { cloudflarePlace } from "@/lib/insights/place";
import { getCounter, type Step } from "@/lib/marketplace/bridge";

export const dynamic = "force-dynamic";
const ROBOT = /bot|crawl|spider|facebookexternal|meta-external|headless|preview/i;
const phoneOf = (u: string) => (/iphone|ipad/i.test(u) ? "iPhone" : /android/i.test(u) ? "Android" : "Computer") + (/instagram/i.test(u) ? ", Instagram" : /fban|fbav/i.test(u) ? ", Facebook" : /whatsapp/i.test(u) ? ", WhatsApp" : "");
const whole = (x: unknown, max: number) => Math.min(max, Math.max(0, Math.round(Number(x) || 0)));
const KINDS = new Set(["view", "tap", "form", "field", "err", "night", "qty", "wa", "back"]);
const pageOf = (p: unknown) => (/^\/[a-z0-9/-]{0,120}$/.test(String(p ?? "")) ? String(p) : "/").replace(/\/book$/, "").slice(0, 80);
const textOf = (x: unknown) => String(x ?? "").replace(/[^\p{L}\p{N} .,&'₹:+%/→()-]/gu, "").replace(/\d{6,}/g, "").trim().slice(0, 40);
const done = () => new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });

/** A group of steps from one visitor's browser. No name, no phone number, nothing they typed. */
export async function POST(request: Request) {
  try {
    const host = request.headers.get("x-forwarded-host") || request.headers.get("host"), ua = request.headers.get("user-agent") ?? "", at = cloudflarePlace();
    if (request.headers.get("origin")?.replace(/^https?:\/\//, "") !== host) return done();
    if ((ROBOT.test(ua) && process.env.NLZ_COUNT_ROBOTS !== "true") || at.asn === 32934 || (at.country && !["IN", "T1"].includes(at.country))) return done(); // 32934 = Meta's review computers
    const h = JSON.parse((await request.text()).slice(0, 6000)) as { v?: string; s?: string; p?: string; e?: string; ev?: unknown[][]; r?: number; sec?: number; sc?: number; ld?: number; net?: string }, web = getCounter(host);
    if (!web || !/^[a-z0-9]{10,14}$/.test(h.v ?? "")) return done();
    const raw = Array.isArray(h.ev) ? h.ev : h.e ? [[0, h.e, h.p]] : []; // the second form: pages opened before this version
    const ev = raw.slice(0, 40).filter((x) => Array.isArray(x) && KINDS.has(String(x[1]))).map((x) => { const t = textOf(x[3]); return [whole(Number(x[0]) * 10, 18000) / 10, x[1], pageOf(x[2]), ...(t ? [t] : [])] as unknown as Step; });
    const sec = whole(h.sec, 900); if (!ev.length && !sec) return done();
    await web.steps({ v: h.v!, s: cleanSource(h.s), ct: at.city.slice(0, 30), dv: phoneOf(ua), p: pageOf(h.p), ev, ...(h.r ? { r: 1 as const } : {}), ...(sec ? { sec, sc: whole(h.sc, 100) } : {}), ...(h.ld ? { ld: whole(h.ld, 60000) } : {}), ...(/^(slow-2g|2g|3g|4g)$/.test(h.net ?? "") ? { net: h.net } : {}) });
  } catch (e) { console.warn("[hit]", e instanceof Error ? e.message : e); }
  return done();
}
