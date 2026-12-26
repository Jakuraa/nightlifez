import { NextResponse } from "next/server";
import { failed, hostOf, noStore, viewer } from "@/lib/admin/access";
import { asPeriod, getInsights } from "@/lib/insights/service";

export const dynamic = "force-dynamic";
/** The numbers of the admin page, for a login or a private link. Names of buyers and the owner's messages leave the server only for a super admin. */
export async function GET(request: Request) {
  const a = await viewer(request, "home"); if ("response" in a) return a.response;
  try {
    const d = await getInsights(asPeriod(new URL(request.url).searchParams.get("period")), hostOf(request)), v = a.viewer;
    return NextResponse.json({ ...d, viewer: v, notes: v.kind === "admin" ? d.notes : [], visitors: v.kind === "admin" ? d.visitors : v.kind === "investor" ? [] : d.visitors.map((x) => ({ ...x, name: "" })) }, { headers: noStore });
  } catch (e) { console.error("[insights]", e); return failed("The numbers could not be read. Please try again.", 503); }
}
