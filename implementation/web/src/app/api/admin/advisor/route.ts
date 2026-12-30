import { NextResponse } from "next/server";
import { failed, gate, noStore } from "@/lib/admin/access";
import { getAdvisor } from "@/lib/intel/advisor";
import { checkSharedRateLimit } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";
/** Alerts, advice with its proof, ads judged by paid bookings, and how much more traffic fits. Only reads. */
export async function GET(request: Request) {
  const g = await gate(request, { on: "intel" }); if ("response" in g) return g.response; const fresh = new URL(request.url).searchParams.get("fresh") === "1";
  if (!(await checkSharedRateLimit(`advisor:${g.actor.id}`, 30, 60_000))) return failed("Please wait a minute.", 429);
  try { return NextResponse.json(g.show(await getAdvisor(fresh)), { headers: noStore }); } catch (e) { console.error("[advisor]", e); return failed("The advice could not be made. Please try again.", 503); }
}
