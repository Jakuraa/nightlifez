import { NextResponse } from "next/server";
import { assertAuthorized } from "@/lib/auth";
import { getSessionFromRequest } from "@/lib/authStore";
import { listOwnActivePromoters, listPromoterPortalCommissions } from "@/lib/growthEngineService";

const SORTS = new Set(["newest", "oldest", "amount_desc"]);
const STATUSES = new Set(["PENDING_PAYMENT", "ON_HOLD", "HELD_REVIEW", "ELIGIBLE", "PAID", "REVERSED", "NON_PAYABLE_DEMO"]);

/** Paginated, filtered, sorted commission history for the caller's ACTIVE promoter records. */
export async function GET(request: Request) {
  const session = await getSessionFromRequest(request);
  const auth = assertAuthorized(session, "promoter:portal:read");
  if (!auth.ok) return auth.response;
  if ((await listOwnActivePromoters(session.user!)).length === 0) {
    return NextResponse.json({ error: "Promoter access is suspended or inactive." }, { status: 403 });
  }
  const sp = new URL(request.url).searchParams;
  const status = sp.get("status") || undefined;
  const sort = sp.get("sort") || "newest";
  if (status && !STATUSES.has(status)) return NextResponse.json({ error: "Invalid status." }, { status: 400 });
  if (!SORTS.has(sort)) return NextResponse.json({ error: "Invalid sort." }, { status: 400 });
  const result = await listPromoterPortalCommissions(session.user!, {
    page: Number(sp.get("page") || 1) || 1,
    pageSize: Number(sp.get("pageSize") || 50) || 50,
    status,
    eventId: sp.get("eventId") || undefined,
    from: sp.get("from") || undefined,
    to: sp.get("to") || undefined,
    sort: sort as "newest" | "oldest" | "amount_desc"
  });
  return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
}
