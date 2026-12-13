/**
 * Browser-side session lookup, shared by every component that wants "who is signed in".
 *
 *  - No nlz_si hint cookie: resolves null WITHOUT a request (anonymous visitors never call
 *    /api/auth/me).
 *  - Hint present: one GET /api/auth/me per tab, kept in memory and reused by every component
 *    and every client-side navigation. A response without a user clears the stale hint.
 *  - Sign-in / sign-out in this tab: call resetClientSession() so the next lookup refetches.
 *
 * The server still decides every permission from the httpOnly session cookie.
 */
import { cookieStringHasHint, SIGNED_IN_HINT_COOKIE } from "./signedInHint.ts";

/** The /api/auth/me user (AuthSessionView["user"]), loosely typed as the callers read it. */
export interface ClientSessionUser {
  id: string;
  phone?: string;
  fullName?: string;
  email?: string;
  role?: string;
  [key: string]: unknown;
}

export interface ClientSession {
  user: ClientSessionUser | null;
  [key: string]: unknown;
}

let lookup: Promise<ClientSession | null> | null = null;

export function hasSignedInHint(): boolean {
  return typeof document !== "undefined" && cookieStringHasHint(document.cookie);
}

function clearHintInBrowser() {
  if (typeof document !== "undefined") document.cookie = `${SIGNED_IN_HINT_COOKIE}=; path=/; max-age=0; samesite=lax`;
}

export function getClientSession(): Promise<ClientSession | null> {
  if (!hasSignedInHint()) return Promise.resolve(null);
  if (!lookup) {
    const p: Promise<ClientSession | null> = fetch("/api/auth/me", { cache: "no-store" })
      .then((r) => (r.ok ? (r.json() as Promise<ClientSession>) : null))
      .then((d) => {
        if (!d?.user) clearHintInBrowser();
        return d?.user ? d : null;
      })
      .catch(() => {
        if (lookup === p) lookup = null; // a network error is not cached
        return null;
      });
    lookup = p;
  }
  return lookup;
}

/** Forget the cached lookup (after sign-in or sign-out in this tab). */
export function resetClientSession(): void {
  lookup = null;
}
