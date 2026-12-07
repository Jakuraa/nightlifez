import { cookies } from "next/headers";
import { getSessionCookieName } from "./auth";
import { getSessionByToken } from "./authStore";

const PREFERRED_CITY_COOKIE = "nlz_preferred_city";

/**
 * Reads the visitor's preferred city slug from the signed-in profile or the
 * browser's `nlz_preferred_city` preference cookie on Server Components.
 */
export async function getPreferredCityFromCookies(): Promise<string | null> {
  try {
    const cookieStore = await cookies();
    const cookieCity = cookieStore.get(PREFERRED_CITY_COOKIE)?.value?.trim() || null;
    if (cookieCity) return cookieCity;
    const token = cookieStore.get(getSessionCookieName())?.value ?? null;
    if (!token) return null;
    const session = await getSessionByToken(token);
    return session.user?.preferredCitySlug ?? null;
  } catch {
    return null;
  }
}
