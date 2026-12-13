import { NextResponse } from "next/server";
import { extractSessionTokenFromRequest, getSessionCookieName } from "@/lib/auth";
import { getSessionByToken, signOutAllUserSessions, signOutToken } from "@/lib/authStore";
import { shouldUseSecureCookie } from "@/lib/runtimeEnv";
import { clearSignedInHint } from "@/lib/signedInHint";

export async function POST(request: Request) {
  const token = extractSessionTokenFromRequest(request);
  let allSessions = false;
  try {
    const body = (await request.json()) as { allSessions?: boolean };
    allSessions = Boolean(body?.allSessions);
  } catch {
    // Optional JSON body
  }

  if (allSessions && token) {
    const session = await getSessionByToken(token);
    if (session.user) {
      await signOutAllUserSessions(session.user.id);
    } else {
      await signOutToken(token);
    }
  } else {
    await signOutToken(token);
  }

  const res = NextResponse.json({ ok: true, allSessions });
  res.cookies.set(getSessionCookieName(), "", {
    httpOnly: true,
    sameSite: "lax",
    secure: shouldUseSecureCookie(request),
    path: "/",
    maxAge: 0
  });
  clearSignedInHint(res, shouldUseSecureCookie(request));
  return res;
}
