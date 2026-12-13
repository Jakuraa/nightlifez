/**
 * "nlz_si=1": a NON-sensitive, script-readable hint that this browser has a session. It holds
 * no identity and grants nothing; every auth decision is still made on the server from the
 * httpOnly session cookie. Its only job is to let the browser SKIP the session lookup
 * (/api/auth/me, /api/saved, the user's RSVPs) for anonymous visitors, who are most traffic.
 *
 * Set on every sign-in, cleared on sign-out and when /api/auth/me finds no session. A stale hint
 * costs one lookup (which then clears it); a missing hint on a signed-in browser is restored by
 * the middleware, which sees the session cookie (presence only, no database).
 *
 * Edge-safe and dependency-free.
 */
export const SIGNED_IN_HINT_COOKIE = "nlz_si";
/** Same lifetime as the session cookie (7 days). */
export const SIGNED_IN_HINT_MAX_AGE_S = 60 * 60 * 24 * 7;

export function hintCookieOptions(secure: boolean) {
  return { httpOnly: false, sameSite: "lax" as const, secure, path: "/", maxAge: SIGNED_IN_HINT_MAX_AGE_S };
}

export function clearedHintCookieOptions(secure: boolean) {
  return { httpOnly: false, sameSite: "lax" as const, secure, path: "/", maxAge: 0 };
}

interface CookieJar {
  cookies: { set: (name: string, value: string, opts: Record<string, unknown>) => unknown };
}

export function setSignedInHint(res: CookieJar, secure: boolean): void {
  res.cookies.set(SIGNED_IN_HINT_COOKIE, "1", hintCookieOptions(secure));
}

export function clearSignedInHint(res: CookieJar, secure: boolean): void {
  res.cookies.set(SIGNED_IN_HINT_COOKIE, "", clearedHintCookieOptions(secure));
}

/** True if a Cookie header / document.cookie string carries the hint. */
export function cookieStringHasHint(cookieString: string | null | undefined): boolean {
  return /(?:^|;\s*)nlz_si=1(?:;|$)/.test(cookieString ?? "");
}
