import { NextResponse } from "next/server";
import { isAuthorizedCronRequest } from "@/lib/cronAuth";
import { runHoldExpirySweep } from "@/lib/holdExpiry";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * GET /api/cron/expire-holds — Vercel Cron, every 5 minutes (vercel.json).
 * Releases unpaid holds whose time ran out and returns their stock. This used to run on
 * every checkout/quote/bookings poll; those reads are now write-free. Reservations still
 * sweep first, so stock is correct even if this job is late or not running.
 */
export async function GET(request: Request) {
  if (!isAuthorizedCronRequest(request.headers.get("authorization"), process.env.CRON_SECRET)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401, headers: NO_STORE });
  }
  const started = performance.now();
  const released = await runHoldExpirySweep();
  const ms = Math.round(performance.now() - started);
  console.info(JSON.stringify({ event: "cron.expire_holds", ...released, ms }));
  return NextResponse.json({ ok: true, released, ms }, { headers: { ...NO_STORE, "Server-Timing": `sweep;dur=${ms}` } });
}
