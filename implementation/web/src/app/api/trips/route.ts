import { NextResponse } from "next/server";
import { listPublishedTrips } from "@/lib/communityModulesService";
import { getPublicCitiesAndEvents } from "@/lib/publicCatalog";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const city = searchParams.get("city") ?? undefined;
  const [trips, { cities }] = await Promise.all([
    listPublishedTrips(city),
    getPublicCitiesAndEvents({})
  ]);
  return NextResponse.json({ trips, cities });
}
