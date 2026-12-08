import { NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/authStore";
import { getAppLaunchMethod, getCheckoutPayVariant, getCheckoutView, parseCheckoutKind } from "@/lib/checkoutService";

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * GET /api/checkout/{ticket|pass}/{id}: the buyer's own checkout state, polled every 5s
 * by the waiting screen. Read-only; expired holds are released as a side effect.
 */
export async function GET(request: Request, context: { params: Promise<{ kind: string; id: string }> }) {
  const { kind: rawKind, id } = await context.params;
  const kind = parseCheckoutKind(rawKind);
  if (!kind) return NextResponse.json({ error: "Not found." }, { status: 404, headers: NO_STORE });
  const session = await getSessionFromRequest(request);
  if (!session.user) {
    return NextResponse.json({ error: "Sign in to see this booking." }, { status: 401, headers: NO_STORE });
  }
  const found = await getCheckoutView(
    kind,
    id,
    { userId: session.user.id, phone: session.user.phone ?? null },
    { userAgent: request.headers.get("user-agent") }
  );
  if (!found) return NextResponse.json({ error: "Not found." }, { status: 404, headers: NO_STORE });
  return NextResponse.json(
    { checkout: found.view, variant: getCheckoutPayVariant(found.organizationId), launchMethod: getAppLaunchMethod() },
    { headers: NO_STORE }
  );
}
