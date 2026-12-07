import { cookies } from "next/headers";
import { getSessionCookieName } from "./auth";
import { getSessionByToken } from "./authStore";

/**
 * Reads the signed-in user's preferred city slug from the session cookie on
 * Server Components, returning null for unauthenticated visitors.
 */
export async function getPreferredCityFromCookies(): Promise<string | null> {
  try {
    const cookieStore = await cookies();
    const token = cookieStore.get(getSessionCookieName())?.value ?? null;
    if (!token) return null;
    const session = await getSessionByToken(token);
    return session.user?.preferredCitySlug ?? null;
  } catch {
    return null;
  }
}
