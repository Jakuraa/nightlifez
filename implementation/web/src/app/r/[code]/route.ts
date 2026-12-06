import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { isLinkPreviewOrBot, recordReferralTouchpoint, resolveReferralDestination } from "@/lib/growthEngineService";
import { getTrustedClientIp } from "@/lib/rateLimit";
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

export async function GET(
  request: Request,
  context: { params: Promise<{ code: string }> }
) {
  const { code } = await context.params;
  const resolved = await resolveReferralDestination(code);
  const baseUrl = new URL(request.url).origin;

  if (!resolved.destinationUrl || !resolved.promoter) {
    return NextResponse.redirect(`${baseUrl}/events`, { status: 302 });
  }

  // Link-preview crawlers (WhatsApp, Instagram, Facebook, X, Slack, Telegram,
  // search bots) fetch every shared link; they must not count as influencer clicks.
  if (isLinkPreviewOrBot(request.headers.get("user-agent"))) {
    return NextResponse.redirect(`${baseUrl}${resolved.destinationUrl}`, { status: 302 });
  }

  const existingVisitor = readCookie(request, "nlz_ref_visitor");
  const visitorToken = existingVisitor || crypto.randomBytes(16).toString("hex");
  const ip = getTrustedClientIp(request);

  await recordReferralTouchpoint(
    {
      code,
      eventId: resolved.link?.eventId ?? resolved.promoter.eventId ?? null,
      touchType: "CLICK",
      placementId: resolved.link?.placementId ?? null,
      utmSource: resolved.link?.utmSource ?? null,
      utmCampaign: resolved.link?.utmCampaign ?? null
    },
    { visitorToken, clientIp: ip }
  );

  const response = NextResponse.redirect(`${baseUrl}${resolved.destinationUrl}`, { status: 302 });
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
  response.cookies.set("nlz_ref_code", resolved.promoter.referralCode, {
    httpOnly: false,
    sameSite: "lax",
    secure: isProd,
    path: "/",
    maxAge: 60 * 60 * 24 * 14
  });
  return response;
}
