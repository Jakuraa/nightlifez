import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/authStore";
import { recordReferralTouchpoint } from "@/lib/growthEngineService";
import { checkSharedRateLimit, getTrustedClientIp } from "@/lib/rateLimit";
import { shouldUseSecureCookie } from "@/lib/runtimeEnv";

function readCookie(request: Request, name: string): string | undefined {
  const raw = request.headers.get("cookie");
  if (!raw) return undefined;
  for (const part of raw.split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k === name) return decodeURIComponent(rest.join("="));
  }
  return undefined;
}

export async function POST(request: Request) {
  const ip = getTrustedClientIp(request);
  const allowed = await checkSharedRateLimit(`touch:${ip}`, 60, 60_000);
  if (!allowed) {
    return NextResponse.json({ error: "Too many tracking requests." }, { status: 429 });
  }

  try {
    const body = await request.json();
    const session = await getSessionFromRequest(request);
    const existingVisitor = readCookie(request, "nlz_ref_visitor");
    const visitorToken =
      existingVisitor ||
      (typeof body?.visitorToken === "string" && body.visitorToken.trim()) ||
      crypto.randomBytes(16).toString("hex");

    const touch = await recordReferralTouchpoint(body, {
      visitorToken,
      userId: session.user?.id ?? null,
      clientIp: ip,
      // Validated server-side: only a live campaign of the creator's organisation covering the event counts.
      campaignId: typeof body?.campaignId === "string" && body.campaignId.trim() ? body.campaignId.trim().slice(0, 64) : null
    });

    const response = NextResponse.json({ tracked: Boolean(touch), touch });
    const isProd = shouldUseSecureCookie(request);
    if (!existingVisitor) {
      response.cookies.set("nlz_ref_visitor", visitorToken, {
        httpOnly: true,
        sameSite: "lax",
        secure: isProd,
        path: "/",
        maxAge: 60 * 60 * 24 * 30
      });
    }
    if (touch) {
      response.cookies.set("nlz_ref_code", String(body.code ?? "").trim().toUpperCase(), {
        httpOnly: false,
        sameSite: "lax",
        secure: isProd,
        path: "/",
        maxAge: 60 * 60 * 24 * 30
      });
    }
    return response;
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Invalid tracking payload" },
      { status: 400 }
    );
  }
}
