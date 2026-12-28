import { NextResponse } from "next/server";
import { failed, hostOf, noStore, viewer } from "@/lib/admin/access";
import { masked } from "@/lib/admin/powers";
import { readCross, readFilter } from "@/lib/insights/dims";
import { asPeriod, getInsights } from "@/lib/insights/service";

export const dynamic = "force-dynamic";
/** The numbers of the admin page, for a login or a private link. Names of buyers and the owner's messages leave the server only for a login that may see customers. */
export async function GET(request: Request) {
  const a = await viewer(request, "home"); if ("response" in a) return a.response;
  try {
    const q = new URL(request.url).searchParams, d = await getInsights(asPeriod(q.get("period")), hostOf(request), Date.now(), null, readFilter(q), readCross(q)), v = a.viewer;
    const see = <T>(x: T): T => (v.phones ? x : masked(x));
    return NextResponse.json({ ...d, viewer: v, notes: v.tabs.includes("whatsapp") ? see(d.notes) : [], visitors: v.tabs.includes("customers") ? see(d.visitors) : v.kind === "investor" ? [] : d.visitors.map((x) => ({ ...x, name: "" })) }, { headers: noStore });
  } catch (e) { console.error("[insights]", e); return failed("The numbers could not be read. Please try again.", 503); }
}
