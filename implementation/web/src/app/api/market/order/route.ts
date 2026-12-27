import { NextResponse } from "next/server";
import { cleanSource } from "@/lib/insights/ads";
import { getCounter, getShopBridge, requireShopBridge } from "@/lib/marketplace/bridge";
import { getTrustedClientIp } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";
const WHATSAPP = "919360403302";
/** The buyer's choice goes to the shop, which checks the age, the price and the stock. The answer is a WhatsApp link with the order code. */
/** One event as it is right now: nights, places left and prices. Public, no personal data. */
export async function GET(request: Request) {
  const slug = new URL(request.url).searchParams.get("slug") ?? "", shop = getShopBridge();
  const code = new URL(request.url).searchParams.get("code");
  if (code && shop && /^[a-z0-9-]{3,90}$/.test(slug)) { // what a discount code does for this event
    try { const r = await shop.code({ slug, code: code.slice(0, 24), ip: getTrustedClientIp(request) }); return NextResponse.json(r, { status: "error" in r ? 409 : 200, headers: { "Cache-Control": "no-store" } }); } catch { return NextResponse.json({ error: "Please try again in a minute." }, { status: 503, headers: { "Cache-Control": "no-store" } }); }
  }
  if (!/^[a-z0-9-]{3,90}$/.test(slug) || !shop) return NextResponse.json(null, { status: 400, headers: { "Cache-Control": "no-store" } });
  try { return NextResponse.json((await shop.list()).find((x) => x.slug === slug) ?? null, { headers: { "Cache-Control": "no-store" } }); } catch { return NextResponse.json(null, { status: 503, headers: { "Cache-Control": "no-store" } }); }
}

export async function POST(request: Request) {
  const no = { "Cache-Control": "no-store" };
  try {
    const b = (await request.json()) as Record<string, unknown>, host = request.headers.get("x-forwarded-host") || request.headers.get("host"), src = cleanSource(String(b.src ?? ""));
    const r = await requireShopBridge().place({
      slug: String(b.slug ?? "").slice(0, 100), night: b.night ? String(b.night).slice(0, 40) : null, ...(b.type !== undefined ? { type: String(b.type).slice(0, 10) } : {}), qty: Number(b.qty), buyer: String(b.buyer ?? "").slice(0, 60), age: Number(b.age),
      gender: String(b.gender ?? ""), total: Number(b.total), ip: getTrustedClientIp(request), web: true, tel: String(b.tel ?? "").slice(0, 20), chat: String(b.chat ?? "").slice(0, 24), src,
      ...(b.promo ? { promo: String(b.promo).slice(0, 24) } : {}), ...(b.ans && typeof b.ans === "object" ? { ans: Object.fromEntries(Object.entries(b.ans as Record<string, unknown>).slice(0, 3).map(([k, v]) => [k.slice(0, 8), String(v ?? "").slice(0, 120)])) } : {})
    });
    if ("error" in r) return NextResponse.json(r, { status: 409, headers: no });
    const o = r as { code: string; total: number; name: string; when: string; qty: number; buyer: string; age: number; gender: string; sent?: boolean; end?: string };
    if (/^[a-z0-9]{10,14}$/.test(String(b.v ?? ""))) { // the visitor steps; a counting fault must never stop a booking
      const web = getCounter(host);
      await Promise.all([web?.hit("order"), web?.visit({ v: String(b.v), e: "order", code: o.code, s: src })]).catch((e) => console.warn("[order count]", e instanceof Error ? e.message : e));
    }
    const text = `Hi NIGHTLIFEZ, book me: ${o.name}, ${o.when.split(",")[0]}, ${o.qty} pass${o.qty > 1 ? "es" : ""}\nName: ${o.buyer}\nAge: ${o.age}\nGender: ${o.gender}\n${o.total ? `Total: ₹${o.total.toLocaleString("en-IN")}` : "Free ticket"}\nOrder: ${o.code}`;
    return NextResponse.json({ code: o.code, url: `https://wa.me/${WHATSAPP}?text=${encodeURIComponent(text)}`, ...(o.sent ? { sent: true, end: o.end } : {}) }, { headers: no });
  } catch (e) {
    console.error("[order]", e);
    return NextResponse.json({ error: "Booking is not connected right now. Please try again in a minute." }, { status: 503, headers: no });
  }
}
