import { NextResponse } from "next/server";
import { checkSharedRateLimit, getTrustedClientIp } from "@/lib/rateLimit";
import { logUpiIntentDiagnostic, upiLaunchDiagnosticSchema } from "@/lib/upiIntentDiagnostics";

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * Safe diagnostic telemetry for client-observed UPI app-launch attempts and outcomes.
 * Never alters booking state, payment status, or ticket issuance.
 */
export async function POST(request: Request) {
  const ip = getTrustedClientIp(request);
  const allowed = await checkSharedRateLimit(`upi-diag:${ip}`, 60, 60_000);
  if (!allowed) {
    return NextResponse.json({ error: "Too many diagnostic events." }, { status: 429, headers: NO_STORE });
  }
  try {
    const body = await request.json();
    const parsed = upiLaunchDiagnosticSchema.parse(body);
    logUpiIntentDiagnostic(parsed);
    return NextResponse.json({ logged: true, verified: false }, { status: 202, headers: NO_STORE });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Invalid diagnostic payload." },
      { status: 400, headers: NO_STORE }
    );
  }
}
