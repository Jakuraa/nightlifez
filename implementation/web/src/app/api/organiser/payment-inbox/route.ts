import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { assertAuthorized } from "@/lib/auth";
import { getSessionFromRequest } from "@/lib/authStore";
import { listPaymentInbox } from "@/lib/paymentInboxService";

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * GET /api/organiser/payment-inbox?organizationId=…&status=…&kind=…&productId=…&q=…
 *     &from=…&to=…&duplicatesOnly=1&sort=submitted_desc&page=1&pageSize=25
 *
 * Unified Direct UPI reconciliation inbox for one organisation. Requires
 * `org:payments:manage` scoped to that organisation.
 */
export async function GET(request: Request) {
  const session = await getSessionFromRequest(request);
  const sp = new URL(request.url).searchParams;
  const organizationId = sp.get("organizationId")?.trim() ?? "";
  if (!organizationId) {
    return NextResponse.json({ error: "organizationId is required." }, { status: 400, headers: NO_STORE });
  }
  const auth = assertAuthorized(session, "org:payments:manage", { organizationId });
  if (!auth.ok) return auth.response;

  const opt = (k: string) => {
    const v = sp.get(k)?.trim();
    return v ? v : undefined;
  };
  const num = (k: string) => {
    const v = opt(k);
    return v === undefined ? undefined : Number(v);
  };
  try {
    const page = await listPaymentInbox({
      organizationId,
      kind: opt("kind"),
      status: opt("status"),
      productId: opt("productId"),
      q: opt("q"),
      from: opt("from"),
      to: opt("to"),
      duplicatesOnly: sp.get("duplicatesOnly") === "1" || sp.get("duplicatesOnly") === "true" ? true : undefined,
      sort: opt("sort"),
      page: num("page"),
      pageSize: num("pageSize")
    });
    return NextResponse.json(page, { headers: NO_STORE });
  } catch (err) {
    if (err instanceof ZodError) {
      return NextResponse.json(
        { error: "Invalid inbox filter.", issues: err.issues.map((i) => `${i.path.join(".")}: ${i.message}`) },
        { status: 400, headers: NO_STORE }
      );
    }
    throw err;
  }
}
