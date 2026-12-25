import { NextResponse } from "next/server";
import { allow, failed, hasStatsKey, hostOf, noStore } from "@/lib/admin/access";
import { getAds } from "@/lib/admin/ads";
import { asPeriod } from "@/lib/insights/service";

export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  if (!hasStatsKey(request)) { const a = await allow(request, "platform:settlements:operate"); if ("response" in a) return a.response; }
  try { return NextResponse.json(await getAds(asPeriod(new URL(request.url).searchParams.get("period")), hostOf(request)), { headers: noStore }); }
  catch (e) { console.error("[ads]", e); return failed("The ads could not be read. Please try again.", 503); }
}
