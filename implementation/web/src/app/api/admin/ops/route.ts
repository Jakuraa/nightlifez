import { NextResponse } from "next/server";
import { gate } from "@/lib/admin/access";
import { getOperationalSnapshot } from "@/lib/opsService";
import { getWhatsAppOperationalChecks } from "@/lib/waCommerce/opsChecks";

export async function GET(request: Request) {
  const g = await gate(request, { on: ["tech", "settings"], or: "platform:kpi:read" });
  if ("response" in g) return g.response;

  const snapshot = await getOperationalSnapshot();
  // WhatsApp checkout / PDF pass delivery checks, platform-wide. A failure here must not hide the snapshot.
  const whatsapp = await getWhatsAppOperationalChecks(null).catch((err) => ({
    status: "CRITICAL" as const,
    error: err instanceof Error ? err.message.slice(0, 160) : "WhatsApp checks failed"
  }));
  return NextResponse.json({ ...snapshot, whatsapp }, { headers: { "Cache-Control": "no-store" } });
}
