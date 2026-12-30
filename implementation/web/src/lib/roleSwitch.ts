import { resetClientSession } from "./clientSession";

/** One number, two hats. The app remembers the last one, and opens there next time. */
export type Role = "guest" | "organiser";
const KEY = "nlz_mode";
export const rememberRole = (r: Role) => { try { localStorage.setItem(KEY, r); } catch { /* private window */ } };
export const lastRole = (): Role => { try { return localStorage.getItem(KEY) === "organiser" ? "organiser" : "guest"; } catch { return "guest"; } };
/** Goes to the other side without a second login. partner.nightlifez.com has its own cookie, so it hands the login over. */
export async function switchRole(to: Role): Promise<void> {
  rememberRole(to); const path = to === "guest" ? "/bookings" : "/organiser/sell";
  if (to === "guest" && location.hostname.startsWith("partner.")) {
    try { const r = await fetch("/api/auth/host-handoff", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ targetSurface: "public", targetPath: path }) }), j = (await r.json()) as { redirectUrl?: string }; if (r.ok && j.redirectUrl) { location.href = j.redirectUrl; return; } } catch { /* the login page of the other side opens */ }
    location.href = `https://nightlifez.com${path}`; return;
  }
  resetClientSession(); location.href = path;
}
