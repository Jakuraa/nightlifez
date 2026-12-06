import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { getSessionFromRequest } from "@/lib/authStore";
import { parseCheckoutKind, submitCheckoutPaid } from "@/lib/checkoutService";
import { checkSharedRateLimit } from "@/lib/rateLimit";

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * POST /api/checkout/{ticket|pass}/{id}/paid  { payerName, utr? }
 *
 * The buyer says "I've paid". This records their claim for the organiser; it never
 * marks anything paid and never issues a ticket or pass.
 */
export async function POST(request: Request, context: { params: Promise<{ kind: string; id: string }> }) {
  const { kind: rawKind, id } = await context.params;
  const kind = parseCheckoutKind(rawKind);
  if (!kind) return NextResponse.json({ error: "Not found." }, { status: 404, headers: NO_STORE });
  const session = await getSessionFromRequest(request);
  if (!session.user) {
    return NextResponse.json({ error: "Sign in to continue." }, { status: 401, headers: NO_STORE });
  }
  if (!(await checkSharedRateLimit(`checkout-paid:${session.user.id}:${id}`, 10, 60_000))) {
    return NextResponse.json({ error: "Too many tries. Wait a minute." }, { status: 429, headers: NO_STORE });
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400, headers: NO_STORE });
  }
  try {
    const checkout = await submitCheckoutPaid(kind, id, body, { userId: session.user.id, phone: session.user.phone ?? null });
    return NextResponse.json({ checkout }, { headers: NO_STORE });
  } catch (err) {
    if (err instanceof ZodError) {
      return NextResponse.json({ error: err.issues[0]?.message ?? "Check the form." }, { status: 400, headers: NO_STORE });
    }
    const message = err instanceof Error ? err.message : "Could not save. Try again.";
    if (message === "Not found.") return NextResponse.json({ error: message }, { status: 404, headers: NO_STORE });
    const conflict = /duplicate utr|can no longer|cannot accept/i.test(message);
    return NextResponse.json({ error: message }, { status: conflict ? 409 : 400, headers: NO_STORE });
  }
}
