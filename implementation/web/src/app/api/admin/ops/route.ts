import { NextResponse } from "next/server";
import { assertAuthorized } from "@/lib/auth";
import { getSessionFromRequest } from "@/lib/authStore";
import { getOperationalSnapshot } from "@/lib/opsService";
import { getWhatsAppOperationalChecks } from "@/lib/waCommerce/opsChecks";

export async function GET(request: Request) {
  const session = await getSessionFromRequest(request);
  const auth = assertAuthorized(session, "platform:kpi:read");
  if (!auth.ok) return auth.response;

  const snapshot = await getOperationalSnapshot();
  // WhatsApp checkout / PDF pass delivery checks, platform-wide. A failure here must not hide the snapshot.
  const whatsapp = await getWhatsAppOperationalChecks(null).catch((err) => ({
    status: "CRITICAL" as const,
    error: err instanceof Error ? err.message.slice(0, 160) : "WhatsApp checks failed"
  }));
  return NextResponse.json({ ...snapshot, whatsapp }, { headers: { "Cache-Control": "no-store" } });
}
