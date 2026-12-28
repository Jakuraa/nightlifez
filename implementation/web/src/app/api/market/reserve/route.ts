import { NextResponse } from "next/server";
import { askReserve, cancelReserve, reserveState } from "@/lib/marketplace/reserve";
import { checkSharedRateLimit, getTrustedClientIp } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";
const json = (v: unknown, status = 200) => NextResponse.json(v, { status, headers: { "Cache-Control": "private, no-store" } });
/** A guest reserves without paying, and reads or cancels it with his own key. */
export async function POST(request: Request) {
  try {
    const b = (await request.json().catch(() => ({}))) as Record<string, unknown>, ip = getTrustedClientIp(request);
    if (typeof b.token === "string") {
      if (!(await checkSharedRateLimit(`rv-read:${ip}`, 60, 60_000))) return json({ error: "Please wait a minute." }, 429);
      if (b.cancel === true) return (await cancelReserve(b.token)) ? json({ ok: true }) : json({ error: "This reservation is gone." }, 404); const s = await reserveState(b.token); return s ? json(s) : json({ error: "This reservation is gone." }, 404);
    }
    if (!(await checkSharedRateLimit(`rv:${ip}`, 5, 10 * 60_000))) return json({ error: "Too many tries. Please wait some minutes." }, 429);
    const phone = String(b.phone ?? "").replace(/\D/g, "").slice(-10); if (phone.length === 10 && !(await checkSharedRateLimit(`rv-tel:${phone}`, 6, 24 * 36e5))) return json({ error: "This number has made many reservations today. Please try again tomorrow." }, 429);
    const r = await askReserve(String(b.slug ?? "").slice(0, 100), b); return json(r, "error" in r ? 409 : 200);
  } catch (e) { if (e instanceof Error && /RESERVATIONS_ONE|reservations_one/.test(e.message)) return json({ error: "This number has a reservation already." }, 409); console.error("[reserve]", e); return json({ error: "Please try again in a minute." }, 503); }
}
