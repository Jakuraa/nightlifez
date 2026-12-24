import { NextResponse } from "next/server";
import { requireShopBridge } from "@/lib/marketplace/bridge";
import { getTrustedClientIp } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";
const WHATSAPP = "919360403302";
/** The buyer's choice goes to the shop, which checks the age, the price and the stock. The answer is a WhatsApp link with the order code. */
export async function POST(request: Request) {
  try {
    const b = (await request.json()) as Record<string, unknown>;
    const r = await requireShopBridge().place({
      slug: String(b.slug ?? "").slice(0, 100), night: b.night ? String(b.night).slice(0, 40) : null, qty: Number(b.qty), buyer: String(b.buyer ?? "").slice(0, 60), age: Number(b.age),
      gender: String(b.gender ?? ""), total: Number(b.total), ip: getTrustedClientIp(request), web: true
    });
    if ("error" in r) return NextResponse.json(r, { status: 409, headers: { "Cache-Control": "no-store" } });
    const o = r as { code: string; total: number; name: string; when: string; qty: number; buyer: string; age: number; gender: string };
    const text = `Hi NIGHTLIFEZ, book me: ${o.name}, ${o.when.split(",")[0]}, ${o.qty} pass${o.qty > 1 ? "es" : ""}\nName: ${o.buyer}\nAge: ${o.age}\nGender: ${o.gender}\nTotal: ₹${o.total.toLocaleString("en-IN")}\nOrder: ${o.code}`;
    return NextResponse.json({ code: o.code, url: `https://wa.me/${WHATSAPP}?text=${encodeURIComponent(text)}` }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Please try again." }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
