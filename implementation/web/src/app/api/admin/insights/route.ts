import { NextResponse } from "next/server";
import { allow, failed, hasStatsKey, hostOf, noStore } from "@/lib/admin/access";
import { asPeriod, getInsights } from "@/lib/insights/service";

export const dynamic = "force-dynamic";
/** Super admin numbers. Opened by a super admin login, or with the owner's private link (/stats/<key>). */
export async function GET(request: Request) {
  if (!hasStatsKey(request)) { const a = await allow(request, "platform:settlements:operate"); if ("response" in a) return a.response; }
  try { return NextResponse.json(await getInsights(asPeriod(new URL(request.url).searchParams.get("period")), hostOf(request)), { headers: noStore }); }
  catch (e) { console.error("[insights]", e); return failed("The numbers could not be read. Please try again.", 503); }
}
