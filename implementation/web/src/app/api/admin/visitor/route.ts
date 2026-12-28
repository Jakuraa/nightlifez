import { NextResponse } from "next/server";
import { failed, hostOf, noStore, viewer } from "@/lib/admin/access";
import { masked } from "@/lib/admin/powers";
import { getStory } from "@/lib/insights/story";

export const dynamic = "force-dynamic";
/** One visitor's steps, from the ad to WhatsApp. */
export async function GET(request: Request) {
  const a = await viewer(request, "behaviour"); if ("response" in a) return a.response;
  if (a.viewer.kind === "investor") return failed("Single visitors are not open for your link.", 403);
  const q = new URL(request.url).searchParams, d = q.get("day") ?? "", v = q.get("id") ?? "";
  if (!/^\d{4}-\d\d-\d\d$/.test(d) || !/^[a-z0-9]{10,14}$/.test(v)) return failed("Unknown visitor.");
  try { const s = await getStory(d, v, hostOf(request)); return s ? NextResponse.json(a.viewer.phones ? s : masked(s), { headers: noStore }) : failed("This visitor is no longer stored.", 404); }
  catch (e) { console.error("[visitor]", e); return failed("The steps could not be read. Please try again.", 503); }
}
