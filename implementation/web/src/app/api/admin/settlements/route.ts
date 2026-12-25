import { NextResponse } from "next/server";
import { assertAuthorized } from "@/lib/auth";
import { getSessionFromRequest } from "@/lib/authStore";
import { isMarketplaceMode } from "@/lib/marketplace/config";
import { createSettlementBatch } from "@/lib/operationsStore";

export async function POST(request: Request) {
  const session = await getSessionFromRequest(request);
  const auth = assertAuthorized(session, "platform:settlements:operate");
  if (!auth.ok) return auth.response;
  // This older batch also counts sales paid straight to an organiser's own UPI. Real settlements are on /admin, tab Money.
  if (isMarketplaceMode()) return NextResponse.json({ error: "Please use the settlement page: /admin, tab Money" }, { status: 410 });

  try {
    const body = await request.json();
    const settlement = await createSettlementBatch(body, {
      id: session.user!.id,
      email: session.user!.email,
      role: session.roles[0] ?? "finance_ops"
    });
    return NextResponse.json({ settlement }, { status: 201 });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Could not create settlement batch";
    const status =
      /already exists|no unsettled balance/i.test(message) ||
      (err as { code?: string })?.code === "23505"
        ? 409
        : 400;
    return NextResponse.json({ error: message }, { status });
  }
}
