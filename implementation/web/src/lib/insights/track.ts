/**
 * Browser side of the visitor counter. Same storage keys as the light nightlifez.com, so a returning visitor stays one visitor.
 * nlzv = random visitor number + the ad they came from (7 days); nlzk = private key from a button in our WhatsApp chat (1 day).
 */
interface V { v: string; s?: string; t?: number; me?: 1; /** first day on the site */ f?: string }
const read = <T,>(k: string): Partial<T> => { try { return JSON.parse(localStorage.getItem(k) || "{}") as Partial<T>; } catch { return {}; } };
const save = (k: string, x: unknown) => { try { localStorage.setItem(k, JSON.stringify(x)); } catch { /* private window */ } };
const WEEK = 7 * 864e5;
let mem: V | null = null;

export function visitor(): V {
  if (mem) return mem;
  const v = read<V>("nlzv") as V;
  if (!/^[a-z0-9]{10,14}$/.test(v.v ?? "")) v.v = [...crypto.getRandomValues(new Uint8Array(12))].map((b) => (b % 36).toString(36)).join("");
  return (mem = v);
}
const today = () => new Date(Date.now() + 330 * 6e4).toISOString().slice(0, 10);
let arrived = false;
/** Reads ?utm_content / ?k / ?me once per page load. Every reader below calls it first, so the order of components does not matter. */
export function arrive(): void {
  if (arrived) return;
  arrived = true;
  const v = visitor(), url = new URL(location.href), p = url.searchParams, k = p.get("k");
  if (k && /^[\w-]{16,24}$/.test(k)) { save("nlzk", { k, t: Date.now() }); p.delete("k"); history.replaceState(history.state, "", url.pathname + url.search + url.hash); }
  const s = (p.get("utm_content") || (k ? "wa-chat" : p.get("fbclid") ? "instagram" : "")).toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 40);
  if (s && !(s === "wa-chat" && v.s && Date.now() - (v.t ?? 0) < WEEK)) { v.s = s; v.t = Date.now(); }
  if (p.get("me") === "1") v.me = 1;
  v.f ??= today();
  save("nlzv", v);
}
export const source = (): string => { arrive(); const v = visitor(); return v.s && Date.now() - (v.t ?? 0) < WEEK ? v.s : ""; };
export const chatKey = (): string | undefined => { arrive(); const j = read<{ k: string; t: number }>("nlzk"); return j.k && (j.t ?? 0) > Date.now() - 864e5 ? j.k : undefined; };
export function track(e: "view" | "form" | "wa" | "type" | "err" | "stay", path = location.pathname, more: { sec?: number; sc?: number; er?: string } = {}): void {
  arrive();
  const v = visitor(); if (v.me) return;
  try { navigator.sendBeacon("/api/hit", JSON.stringify({ e, v: v.v, s: source(), p: path, ...(v.f && v.f < today() ? { r: 1 } : {}), ...more })); } catch { /* counting must never break the page */ }
}
