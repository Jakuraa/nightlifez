import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { assertAuthorized } from "@/lib/auth";
import { getSessionFromRequest } from "@/lib/authStore";
import { asPeriod, getInsights } from "@/lib/insights/service";

export const dynamic = "force-dynamic";
const no = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };
/** Super admin numbers. Opened by a super admin login, or with the owner's private link (/stats/<key>). */
export async function GET(request: Request) {
  const url = new URL(request.url), key = request.headers.get("x-stats-key") ?? "", want = process.env.NIGHTLIFEZ_STATS_KEY?.trim() ?? "";
  const byKey = want.length >= 24 && key.length === want.length && crypto.timingSafeEqual(Buffer.from(key), Buffer.from(want));
  if (!byKey) {
    const a = assertAuthorized(await getSessionFromRequest(request), "platform:settlements:operate");
    if (!a.ok) return a.response;
  }
  try { return NextResponse.json(await getInsights(asPeriod(url.searchParams.get("period")), request.headers.get("x-forwarded-host") || request.headers.get("host")), { headers: no }); }
  catch (e) { console.error("[insights]", e); return NextResponse.json({ error: "The numbers could not be read. Please try again." }, { status: 503, headers: no }); }
}
