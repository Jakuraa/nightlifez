import { NextResponse } from "next/server";
import { extractSessionTokenFromRequest, SESSION_COOKIE_NAME } from "@/lib/auth";
import { getSessionByToken, signOutAllUserSessions, signOutToken } from "@/lib/authStore";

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
  res.cookies.set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 0
  });
  return res;
}
