import { NextResponse } from "next/server";
import { getSessionCookieName } from "@/lib/auth";
import { getSessionFromRequest } from "@/lib/authStore";
import {
  createHostHandoffRedirect,
  HostHandoffError,
  redeemHostHandoffToken
} from "@/lib/hostHandoffService";
import { isAllowedHost } from "@/lib/hostRouting";
import { shouldUseSecureCookie } from "@/lib/runtimeEnv";
import { setSignedInHint } from "@/lib/signedInHint";

export async function POST(request: Request) {
  const session = await getSessionFromRequest(request);
  const body = (await request.json().catch(() => null)) as {
    targetSurface?: "public" | "admin" | "partner";
    targetPath?: string;
  } | null;

  const targetSurface = body?.targetSurface;
  if (targetSurface !== "public" && targetSurface !== "admin" && targetSurface !== "partner") {
    return NextResponse.json({ error: "Invalid target surface." }, { status: 400 });
  }

  try {
    const forwardedProto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
    const protocol = forwardedProto ? `${forwardedProto}:` : new URL(request.url).protocol || "https:";
    const result = createHostHandoffRedirect({
      session,
      targetSurface,
      targetPath: body?.targetPath,
      requestHostHeader: request.headers.get("x-forwarded-host") || request.headers.get("host"),
      protocol
    });
    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof HostHandoffError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: "Could not create host handoff." }, { status: 500 });
  }
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const token = url.searchParams.get("token") ?? "";
  try {
    const rawHost =
      request.headers.get("x-forwarded-host")?.split(",")[0]?.trim() ||
      request.headers.get("host")?.split(",")[0]?.trim() ||
      "";
    const { sessionToken, destinationPath } = await redeemHostHandoffToken({
      token,
      requestHostHeader: rawHost
    });
    const forwardedProto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
    const proto = (forwardedProto || url.protocol || "https:").replace(/:$/, "");
    const redirectTarget =
      rawHost && isAllowedHost(rawHost)
        ? `${proto}://${rawHost}${destinationPath}`
        : new URL(destinationPath, request.url);
    const redirectRes = NextResponse.redirect(redirectTarget, { status: 302 });
    redirectRes.cookies.set(getSessionCookieName(), sessionToken, {
      httpOnly: true,
      sameSite: "lax",
      secure: shouldUseSecureCookie(request),
      path: "/",
      maxAge: 60 * 60 * 24 * 7
    });
    setSignedInHint(redirectRes, shouldUseSecureCookie(request));
    return redirectRes;
  } catch (err) {
    if (err instanceof HostHandoffError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: "Host handoff failed." }, { status: 500 });
  }
}
