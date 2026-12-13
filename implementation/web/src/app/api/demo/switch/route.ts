import { NextResponse } from "next/server";
import { getSessionCookieName } from "@/lib/auth";
import { switchDemoPersona } from "@/lib/demoService";
import { isDemoMode, isProductionRuntime, shouldUseSecureCookie } from "@/lib/runtimeEnv";
import { setSignedInHint } from "@/lib/signedInHint";

export async function POST(request: Request) {
  if (isProductionRuntime() || !isDemoMode()) {
    return NextResponse.json(
      { error: "Demo persona switching is disabled outside the isolated DEMO environment." },
      { status: 403 }
    );
  }
  try {
    const body = (await request.json()) as { personaId?: string };
    if (!body?.personaId) {
      return NextResponse.json({ error: "personaId is required." }, { status: 400 });
    }
    const result = await switchDemoPersona(body.personaId);
    const res = NextResponse.json(result.session, { status: 200 });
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
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not switch demo persona" },
      { status: 400 }
    );
  }
}
