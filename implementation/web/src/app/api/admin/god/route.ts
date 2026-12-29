import { NextResponse } from "next/server";
import { failed, gate, hostOf, noStore } from "@/lib/admin/access";
import { orgLife, orgWatch, pageStays } from "@/lib/admin/god";
import { getAdvisor, pastReviews } from "@/lib/intel/advisor";
import { checkSharedRateLimit } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";
/** Everything people do: seconds on each page, what every organiser does, and the review of each week. Only reads. */
export async function GET(request: Request) {
  const g = await gate(request, { on: "god" }); if ("response" in g) return g.response; const q = new URL(request.url).searchParams, part = q.get("part");
  if (!(await checkSharedRateLimit(`god:${g.actor.id}`, 40, 60_000))) return failed("Please wait a minute.", 429);
  try {
    if (part === "stay") return NextResponse.json(await pageStays(hostOf(request)), { headers: noStore });
    if (part === "orgs") return NextResponse.json(g.show(await orgWatch()), { headers: noStore });
    if (part === "org") { const id = q.get("id") ?? ""; return /^[\w-]{4,64}$/.test(id) ? NextResponse.json(g.show(await orgLife(id)), { headers: noStore }) : failed("Unknown organiser."); }
    if (part === "week") { const [a, past] = await Promise.all([getAdvisor(), pastReviews()]); return NextResponse.json({ now: a.review, at: a.at, past, advice: a.advice.slice(0, 5).map((x) => ({ id: x.id, title: x.title, todo: x.todo, area: x.area })) }, { headers: noStore }); }
    return failed("Unknown page.");
  } catch (e) { console.error("[god]", e); return failed("This could not be read. Please try again.", 503); }
}
