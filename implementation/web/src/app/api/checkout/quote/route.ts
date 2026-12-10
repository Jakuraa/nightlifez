import { NextResponse } from "next/server";
import { calculatePriceBreakdown } from "@nightlifez/shared";
import { getPassSpotsLeft } from "@/lib/communityModulesService";
import { getLapsedHeldQuantities } from "@/lib/holdExpiry";
import { getEventDetail } from "@/lib/repository";

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * GET /api/checkout/quote?eventSlug=…&tierId=…&quantity=…[&offerCode=…]
 *   Live remaining stock for every tier and the server-calculated total for one tier ×
 *   quantity (and promo code), with the same pricing the booking will use.
 * GET /api/checkout/quote?planId=…
 *   Spots left on an Exclusive Access plan (null when the plan has no limit).
 * Read-only and polled (every 15s per open picker), so it never writes: holds that have
 * lapsed but not been swept yet are added back to "remaining" instead of being expired here.
 */
export async function GET(request: Request) {
  const sp = new URL(request.url).searchParams;
  const planId = sp.get("planId")?.trim() ?? "";
  if (planId) {
    const spots = await getPassSpotsLeft(planId);
    if (!spots) return NextResponse.json({ error: "Pass not found." }, { status: 404, headers: NO_STORE });
    return NextResponse.json(spots, { headers: NO_STORE });
  }
  const eventSlug = sp.get("eventSlug")?.trim() ?? "";
  if (!eventSlug) return NextResponse.json({ error: "eventSlug or planId is required." }, { status: 400, headers: NO_STORE });
  const [detail, lapsed] = await Promise.all([getEventDetail(eventSlug), getLapsedHeldQuantities(eventSlug)]);
  if (!detail) return NextResponse.json({ error: "Event not found." }, { status: 404, headers: NO_STORE });
  const { event } = detail;
  const tiers = event.tiers.map((t) => ({
    id: t.id,
    remaining: t.remainingQuota + (lapsed.get(t.id) ?? 0),
    maxPerOrder: t.maxPerOrder,
    priceInr: t.priceInr
  }));
  const tierId = sp.get("tierId")?.trim() ?? "";
  const quantity = Math.floor(Number(sp.get("quantity") ?? 0));
  const tier = event.tiers.find((t) => t.id === tierId);
  if (!tier || !(quantity >= 1 && quantity <= 10)) {
    return NextResponse.json({ tiers, quote: null }, { headers: NO_STORE });
  }
  const offerCode = sp.get("offerCode")?.trim().slice(0, 40) || null;
  const b = calculatePriceBreakdown({ tiers: event.tiers, selections: [{ tierId, quantity }], offers: event.offers, offerCode });
  return NextResponse.json(
    {
      tiers,
      quote: {
        tierId,
        quantity,
        offerCode: b.appliedOfferCode ?? null,
        offerRejectionReason: b.offerRejectionReason ?? null,
        subtotalInr: b.subtotalInr,
        discountInr: b.discountInr,
        feeInr: b.convenienceFeeInr + b.gstInr,
        totalInr: b.totalInr
      }
    },
    { headers: NO_STORE }
  );
}
