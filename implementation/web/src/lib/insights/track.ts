/**
 * Browser side of the visitor counter. Same storage keys as the light nightlifez.com, so a returning visitor stays one visitor.
 * nlzv = random visitor number + the ad they came from (7 days); nlzk = private key from a button in our WhatsApp chat (1 day).
 */
import { sourceOf } from "./ads.ts";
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
  const s = sourceOf(p, k, document.referrer);
  if (s && !(s === "wa-chat" && v.s && Date.now() - (v.t ?? 0) < WEEK)) { v.s = s; v.t = Date.now(); }
  if (p.get("me") === "1") v.me = 1;
  v.f ??= today();
  save("nlzv", v);
}
export const source = (): string => { arrive(); const v = visitor(); return v.s && Date.now() - (v.t ?? 0) < WEEK ? v.s : ""; };
export const chatKey = (): string | undefined => { arrive(); const j = read<{ k: string; t: number }>("nlzk"); return j.k && (j.t ?? 0) > Date.now() - 864e5 ? j.k : undefined; };
type E = "view" | "tap" | "form" | "field" | "err" | "night" | "qty" | "wa" | "back";
interface Item { t: number; e: E; p: string; x?: string }
let opened = false, q: Item[] = [], timer: ReturnType<typeof setTimeout> | undefined, due = 0, meter: (() => { sec: number; sc: number; ld?: number; net?: string }) | null = null;
/** The page's own clock and scroll depth, read each time a group is sent. */
export function setMeter(f: typeof meter): void { meter = f; }
/** Sends everything waiting in one small request: many steps, one call. */
export function flush(): void {
  clearTimeout(timer); timer = undefined; due = 0;
  try {
    const v = visitor(), m = meter?.() ?? { sec: 0, sc: 0 }, ev = q.splice(0, 40), now = Date.now();
    if (v.me || (!ev.length && !m.sec)) return;
    navigator.sendBeacon("/api/hit", JSON.stringify({ v: v.v, s: source(), p: location.pathname, ev: ev.map((i) => [Math.round((now - i.t) / 100) / 10, i.e, i.p, ...(i.x ? [i.x] : [])]), ...(v.f && v.f < today() ? { r: 1 } : {}), ...m }));
  } catch { /* counting must never break the page */ }
}
const WAIT: Partial<Record<E, number>> = { form: 300, err: 300, wa: 0, view: 1500 };
export function track(e: E, path = location.pathname, x?: string): void {
  arrive();
  try { dispatchEvent(new CustomEvent("nlz", { detail: e })); dispatchEvent(new CustomEvent("nlz-step", { detail: { e, p: path, x } })); } catch { /* no listener */ } // an organiser's own ad tags listen here
  if (visitor().me) return;
  q.push({ t: Date.now(), e, p: path, ...(x ? { x: x.slice(0, 40) } : {}) });
  const w = opened ? WAIT[e] ?? 8000 : 0, at = Date.now() + w; opened = true; // the first page counts at once: many ad visitors leave within a second
  if (!w) return flush();
  if (!timer || at < due) { clearTimeout(timer); due = at; timer = setTimeout(flush, w); }
}
