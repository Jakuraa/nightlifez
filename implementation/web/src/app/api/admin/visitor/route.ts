import { NextResponse } from "next/server";
import { allow, failed, hasStatsKey, hostOf, noStore } from "@/lib/admin/access";
import { getStory } from "@/lib/insights/story";

export const dynamic = "force-dynamic";
/** One visitor's steps, from the ad to WhatsApp. */
export async function GET(request: Request) {
  if (!hasStatsKey(request)) { const a = await allow(request, "platform:settlements:operate"); if ("response" in a) return a.response; }
  const q = new URL(request.url).searchParams, d = q.get("day") ?? "", v = q.get("id") ?? "";
  if (!/^\d{4}-\d\d-\d\d$/.test(d) || !/^[a-z0-9]{10,14}$/.test(v)) return failed("Unknown visitor.");
  try { const s = await getStory(d, v, hostOf(request)); return s ? NextResponse.json(s, { headers: noStore }) : failed("This visitor is no longer stored.", 404); }
  catch (e) { console.error("[visitor]", e); return failed("The steps could not be read. Please try again.", 503); }
}
