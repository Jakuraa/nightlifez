import { NextResponse } from "next/server";
import { assertAuthorized } from "@/lib/auth";
import { getSessionFromRequest } from "@/lib/authStore";
import { getWhatsAppOperationalChecks } from "@/lib/waCommerce/opsChecks";

/** GET /api/organiser/whatsapp-health?organizationId=… — WhatsApp checkout and pass delivery checks for one organisation. */
export async function GET(request: Request) {
  const session = await getSessionFromRequest(request);
  const organizationId = new URL(request.url).searchParams.get("organizationId") ?? "";
  const auth = assertAuthorized(session, "org:comms:read", { organizationId });
  if (!auth.ok) return auth.response;
  return NextResponse.json(await getWhatsAppOperationalChecks(organizationId), { headers: { "Cache-Control": "no-store" } });
}
