import { NextResponse } from "next/server";
import { isAuthorizedCronRequest } from "@/lib/cronAuth";
import { runCasts } from "@/lib/marketplace/casts";

export const dynamic = "force-dynamic";
/** Planned phone messages. Called by the clock of the server only when one is due. */
export async function GET(request: Request) {
  if (!isAuthorizedCronRequest(request.headers.get("authorization"), process.env.CRON_SECRET)) return NextResponse.json({ error: "Unauthorized." }, { status: 401, headers: { "Cache-Control": "no-store" } });
  const sent = await runCasts(); console.info(JSON.stringify({ event: "cron.casts", sent })); return NextResponse.json({ ok: true, sent }, { headers: { "Cache-Control": "no-store" } });
}
