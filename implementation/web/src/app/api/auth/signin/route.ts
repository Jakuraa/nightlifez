import { NextResponse } from "next/server";
import { checkRateLimit, getSessionCookieName } from "@/lib/auth";
import { signInUser } from "@/lib/authStore";
import { shouldUseSecureCookie } from "@/lib/runtimeEnv";
import { setSignedInHint } from "@/lib/signedInHint";

export async function POST(request: Request) {
  const ip = request.headers.get("x-forwarded-for") ?? "local";
  if (!checkRateLimit(`signin:${ip}`, 25, 60_000)) {
    return NextResponse.json({ error: "Too many sign-in attempts. Please wait a minute." }, { status: 429 });
  }
  try {
    const body = await request.json();
    const result = await signInUser(body);
    const res = NextResponse.json(result, { status: 200 });
    res.cookies.set(getSessionCookieName(), result.token, {
      httpOnly: true,
      sameSite: "lax",
      secure: shouldUseSecureCookie(request),
      path: "/",
      maxAge: 60 * 60 * 24 * 7
    });
    setSignedInHint(res, shouldUseSecureCookie(request));
    return res;
  } catch (err) {
    const message = err instanceof Error ? err.message : "Authentication failed";
    return NextResponse.json({ error: message }, { status: 401 });
  }
}
