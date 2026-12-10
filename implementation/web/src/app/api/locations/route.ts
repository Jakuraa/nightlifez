import { NextResponse } from "next/server";
import type { LocationType } from "@nightlifez/shared";
import { PUBLIC_CDN_CACHE_CONTROL, getCachedLocationCatalog } from "@/lib/publicCatalog";
import { listLocationDirectory } from "@/lib/repository";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const q = searchParams.get("q") ?? undefined;
  const letter = searchParams.get("letter") ?? undefined;
  const typeParam = searchParams.get("type")?.toUpperCase();
  const type: LocationType | "ALL" =
    typeParam === "CITY" || typeParam === "TOWN" || typeParam === "LOCALITY" ? typeParam : "ALL";
  const countryCode = searchParams.get("country")?.toUpperCase() || "IN";
  const popularOnly = searchParams.get("popular") === "1" || searchParams.get("popular") === "true";

  const latStr = searchParams.get("lat");
  const lngStr = searchParams.get("lng");
  const lat = latStr !== null && latStr !== "" ? Number(latStr) : null;
  const lng = lngStr !== null && lngStr !== "" ? Number(lngStr) : null;

  const limitRaw = searchParams.get("limit");
  const offsetRaw = searchParams.get("offset");
  const limit = limitRaw ? Number(limitRaw) : 250;
  const offset = offsetRaw ? Number(offsetRaw) : 0;

  try {
    const result = await listLocationDirectory({
      q,
      letter,
      type,
      countryCode,
      popularOnly,
      lat: lat !== null && Number.isFinite(lat) ? lat : null,
      lng: lng !== null && Number.isFinite(lng) ? lng : null,
      limit: Number.isFinite(limit) ? limit : 250,
      offset: Number.isFinite(offset) ? offset : 0,
      // ~5k rows: loaded once per warm instance instead of on every keystroke search.
      catalog: await getCachedLocationCatalog()
    });
    return NextResponse.json(result, { headers: { "Cache-Control": PUBLIC_CDN_CACHE_CONTROL } });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Could not load locations directory";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
