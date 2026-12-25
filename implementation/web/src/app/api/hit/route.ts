import { cleanSource } from "@/lib/insights/ads";
import { cloudflarePlace } from "@/lib/insights/place";
import { getCounter } from "@/lib/marketplace/bridge";

export const dynamic = "force-dynamic";
const ROBOT = /bot|crawl|spider|facebookexternal|meta-external|headless|preview/i;
const phoneOf = (u: string) => (/iphone|ipad/i.test(u) ? "iPhone" : /android/i.test(u) ? "Android" : "Computer") + (/instagram/i.test(u) ? ", Instagram" : /fban|fbav/i.test(u) ? ", Facebook" : /whatsapp/i.test(u) ? ", WhatsApp" : "");
const whole = (x: unknown, max: number) => Math.min(max, Math.max(0, Math.round(Number(x) || 0)));
const done = () => new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });

/** One count from a visitor's browser: page view, booking form opened, WhatsApp tapped. No name, no phone number. */
export async function POST(request: Request) {
  try {
    const host = request.headers.get("x-forwarded-host") || request.headers.get("host"), ua = request.headers.get("user-agent") ?? "", at = cloudflarePlace();
    if (request.headers.get("origin")?.replace(/^https?:\/\//, "") !== host) return done();
    if ((ROBOT.test(ua) && process.env.NLZ_COUNT_ROBOTS !== "true") || at.asn === 32934 || (at.country && !["IN", "T1"].includes(at.country))) return done(); // 32934 = Meta's review computers
    const h = JSON.parse((await request.text()).slice(0, 500)) as Record<string, string> & { sec?: number; sc?: number; r?: number }, web = getCounter(host);
    if (!web || !/^[a-z0-9]{10,14}$/.test(h.v ?? "") || !["view", "form", "wa", "type", "err", "stay"].includes(h.e ?? "")) return done();
    const p = (/^\/[a-z0-9/-]{0,120}$/.test(h.p ?? "") ? h.p! : "/").replace(/\/book$/, "").slice(0, 100), slug = p.match(/^\/events\/([a-z0-9-]+)$/)?.[1];
    await Promise.all([
      h.e === "form" ? web.hit(`book:${(slug ?? "").slice(0, 16)}`) : h.e === "view" || h.e === "wa" ? web.hit(h.e) : null,
      h.e === "view" && slug ? web.hit(`p:${slug}`) : null,
      web.visit({ v: h.v!, e: h.e!, s: cleanSource(h.s), p, ct: at.city.slice(0, 30), dv: phoneOf(ua), m: 1, ...(h.r ? { r: 1 as const } : {}),
        ...(h.e === "stay" ? { sec: whole(h.sec, 900), sc: whole(h.sc, 100) } : {}), ...(h.e === "err" && ["name", "age", "under21", "number", "gender", "shop"].includes(h.er ?? "") ? { er: h.er! } : {}) })
    ]);
  } catch (e) { console.warn("[hit]", e instanceof Error ? e.message : e); }
  return done();
}
