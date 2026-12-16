import { NextResponse } from "next/server";
import { getSessionFromRequest, recordAuditLog } from "@/lib/authStore";
import { renderPassPdf } from "@/lib/pdf/passDocument";
import {
  buildPassPdfModel,
  isPassPdfEnabled,
  loadBookingForPasses,
  passPdfFileName,
  passPrintability,
  resolvePassAccess
} from "@/lib/passPdfService";
import { checkSharedRateLimit, getTrustedClientIp } from "@/lib/rateLimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const WALLET_COOKIE_NAME = "nlz_wallet";

// A pass names its holder: never cache it anywhere, never leak the URL onward.
const PRIVATE_HEADERS = {
  "Cache-Control": "private, no-store, max-age=0",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex, nofollow"
};

function readCookieValue(request: Request, name: string): string | undefined {
  const raw = request.headers.get("cookie");
  if (!raw) return undefined;
  for (const part of raw.split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k === name) return decodeURIComponent(rest.join("="));
  }
  return undefined;
}

function notFound(): NextResponse {
  return NextResponse.json({ error: "Pass not found." }, { status: 404, headers: PRIVATE_HEADERS });
}

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  if (!isPassPdfEnabled()) return notFound();

  const ip = getTrustedClientIp(request);
  if (!(await checkSharedRateLimit(`passpdf:ip:${ip}`, 30, 60_000))) {
    return NextResponse.json({ error: "Too many downloads. Please wait a minute." }, { status: 429, headers: PRIVATE_HEADERS });
  }

  const { id } = await context.params;
  const booking = await loadBookingForPasses(id);
  if (!booking) return notFound();

  const session = await getSessionFromRequest(request);
  const access = resolvePassAccess(session, readCookieValue(request, WALLET_COOKIE_NAME), booking);
  // Same answer for "no such booking" and "not yours", so IDs cannot be probed.
  if (!access.allowed) return notFound();

  if (!(await checkSharedRateLimit(`passpdf:${access.actorKey}`, 20, 60_000))) {
    return NextResponse.json({ error: "Too many downloads. Please wait a minute." }, { status: 429, headers: PRIVATE_HEADERS });
  }

  const printability = passPrintability(booking);
  if (printability === "GONE") {
    return NextResponse.json(
      { error: "This booking was cancelled or refunded, so it has no valid pass." },
      { status: 410, headers: PRIVATE_HEADERS }
    );
  }
  if (printability === "NOT_READY") {
    return NextResponse.json(
      { error: "Passes are issued after the organiser verifies your payment." },
      { status: 409, headers: PRIVATE_HEADERS }
    );
  }

  const model = await buildPassPdfModel(booking);
  const bytes = await renderPassPdf(model);

  await recordAuditLog({
    actorUserId: access.actorUserId,
    actorEmail: null,
    actorRole: access.via,
    action: "PASS_PDF_DOWNLOADED",
    targetType: "booking",
    targetId: booking.id,
    afterJson: { tickets: model.tickets.length, via: access.via }
  }).catch(() => {});

  return new NextResponse(Buffer.from(bytes), {
    status: 200,
    headers: {
      ...PRIVATE_HEADERS,
      "Content-Type": "application/pdf",
      "Content-Length": String(bytes.byteLength),
      "Content-Disposition": `attachment; filename="${passPdfFileName(booking)}"`
    }
  });
}
