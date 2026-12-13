import { NextResponse } from "next/server";
import { eventQuerySchema } from "@nightlifez/shared";
import { PUBLIC_CDN_CACHE_CONTROL, getPublicCitiesAndEvents } from "@/lib/publicCatalog";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const parsed = eventQuerySchema.safeParse({
    city: searchParams.get("city") ?? undefined,
    category: searchParams.get("category") ?? undefined,
    q: searchParams.get("q") ?? undefined,
    dateWindow: searchParams.get("dateWindow") ?? undefined,
    sort: searchParams.get("sort") ?? undefined
  });

  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid query parameters" }, { status: 400 });
  }

  // Public catalogue only (no session read): cached in the Data Cache and at the CDN.
  const data = await getPublicCitiesAndEvents(parsed.data);
  return NextResponse.json(data, { headers: { "Cache-Control": PUBLIC_CDN_CACHE_CONTROL } });
}
