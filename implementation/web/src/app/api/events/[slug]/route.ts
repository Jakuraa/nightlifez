import { NextResponse } from "next/server";
import { PUBLIC_CDN_CACHE_CONTROL, getPublicEventDetail } from "@/lib/publicCatalog";

/** Public event detail (no session read). Live stock for checkout is /api/checkout/quote. */
export async function GET(
  _request: Request,
  context: { params: Promise<{ slug: string }> }
) {
  const { slug } = await context.params;
  const data = await getPublicEventDetail(slug);
  if (!data) {
    return NextResponse.json({ error: "Event not found" }, { status: 404 });
  }
  return NextResponse.json(data, { headers: { "Cache-Control": PUBLIC_CDN_CACHE_CONTROL } });
}
