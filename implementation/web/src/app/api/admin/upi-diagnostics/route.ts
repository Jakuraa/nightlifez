import { NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/authStore";
import {
  UpiDiagnosticsError,
  generateUpiDiagnostics,
  isUpiDiagnosticsAvailable,
  listUpiDiagnosticsOrganisations
} from "@/lib/upiDiagnosticsService";

// Preview-only, owner/admin-only, read-only. Never confirms a booking.
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

function errorResponse(err: unknown) {
  if (err instanceof UpiDiagnosticsError) {
    return NextResponse.json({ error: err.message }, { status: err.status, headers: NO_STORE });
  }
  return NextResponse.json({ error: "UPI diagnostics failed." }, { status: 500, headers: NO_STORE });
}

export async function GET(request: Request) {
  if (!isUpiDiagnosticsAvailable()) return NextResponse.json({ error: "Not found." }, { status: 404 });
  try {
    const session = await getSessionFromRequest(request);
    return NextResponse.json(await listUpiDiagnosticsOrganisations(session), { headers: NO_STORE });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function POST(request: Request) {
  if (!isUpiDiagnosticsAvailable()) return NextResponse.json({ error: "Not found." }, { status: 404 });
  try {
    const session = await getSessionFromRequest(request);
    const body = await request.json().catch(() => null);
    return NextResponse.json(await generateUpiDiagnostics(session, body), { headers: NO_STORE });
  } catch (err) {
    return errorResponse(err);
  }
}
