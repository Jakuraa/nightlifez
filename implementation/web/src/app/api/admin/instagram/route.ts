import { NextResponse } from "next/server";
import { failed, hostOf, noStore, viewer } from "@/lib/admin/access";
import { getInstagram } from "@/lib/admin/instagram";
import { asPeriod } from "@/lib/insights/service";

export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  const a = await viewer(request, "instagram"); if ("response" in a) return a.response;
  try { return NextResponse.json(await getInstagram(asPeriod(new URL(request.url).searchParams.get("period")), hostOf(request)), { headers: noStore }); }
  catch (e) { console.error("[instagram]", e); return failed("Instagram could not be read. Please try again.", 503); }
}
