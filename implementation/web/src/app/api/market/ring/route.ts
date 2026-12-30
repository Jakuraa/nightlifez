import { NextResponse } from "next/server";
import { syncPaidOrders } from "@/lib/marketplace/orders";
import { checkSharedRateLimit } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";
/** The WhatsApp assistant calls this right after a payment, so the sale rings at once. It takes and gives no data: anybody else who calls it only makes us look for new sales, at most 20 times a minute. */
export async function POST() {
  const no = { headers: { "Cache-Control": "no-store" } }; if (!(await checkSharedRateLimit("ring", 20, 60_000))) return NextResponse.json({ ok: true }, no);
  try { const n = await syncPaidOrders(); if (n) (await import("@/lib/publicCatalog")).invalidateCounts(); } catch (e) { console.error("[ring]", e instanceof Error ? e.message : e); } return NextResponse.json({ ok: true }, no);
}
