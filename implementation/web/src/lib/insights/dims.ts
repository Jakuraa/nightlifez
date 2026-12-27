import { cleanSource, sourceName } from "./ads.ts";

/** Time and filters of every report. No database and no secrets here: the browser uses it too. */
export type Period = "today" | "yesterday" | "week" | "month" | `${string}..${string}`;
const FIXED: Record<string, number[]> = { today: [0], yesterday: [1], week: [0, 1, 2, 3, 4, 5, 6], month: [...Array(30).keys()] }, DAY = 864e5;
const ist = (t: number) => new Date(t + 330 * 6e4).toISOString().slice(0, 10), utc = (d: string) => Date.parse(`${d}T00:00:00Z`);
/** The visitor counter keeps 60 days. */
export const MAX_DAYS = 60;
/** "today", "week"… or two dates like "2026-12-01..2026-12-28". Anything else becomes today. */
export function asPeriod(s: string | null | undefined, now = Date.now()): Period {
  if (s && s in FIXED) return s as Period;
  const m = /^(20\d\d-\d\d-\d\d)\.\.(20\d\d-\d\d-\d\d)$/.exec(s ?? ""); if (!m) return "today";
  const today = ist(now); let a = m[1]!, b = m[2]!; if (Number.isNaN(utc(a)) || Number.isNaN(utc(b))) return "today";
  if (a > b) [a, b] = [b, a]; if (b > today) b = today; if (a > b) a = b;
  const first = new Date(utc(b) - (MAX_DAYS - 1) * DAY).toISOString().slice(0, 10); if (a < first) a = first;
  return `${a}..${b}`;
}
/** The days of a period, newest first. */
export function daysOf(p: Period, now = Date.now()): string[] {
  if (p in FIXED) return FIXED[p]!.map((i) => ist(now - i * DAY));
  const [a = "", b = ""] = p.split(".."), out: string[] = []; for (let t = utc(b); t >= utc(a); t -= DAY) out.push(new Date(t).toISOString().slice(0, 10)); return out;
}

export const DIMS = ["channel", "source", "city", "device", "os", "browser", "net", "landing", "who", "weekday", "hour", "event", "category", "organiser"] as const;
export type Dim = (typeof DIMS)[number];
export const DIM_NAME: Record<Dim, string> = { channel: "Channel", source: "Ad or source", city: "City", device: "Device", os: "Phone system", browser: "Browser or app", net: "Internet", landing: "First page", who: "New or back", weekday: "Weekday", hour: "Hour", event: "Event", category: "Category", organiser: "Organiser" };
export type Filter = Partial<Record<Dim, string>>;
/** Reads "f_city=Chennai&f_os=Android" from an address. */
export function readFilter(q: URLSearchParams): Filter { const f: Filter = {}; for (const d of DIMS) { const v = q.get(`f_${d}`)?.trim().slice(0, 120); if (v) f[d] = v; } return f; }
/** "city,hour": which two dimensions stand against each other. */
export function readCross(q: URLSearchParams): [Dim, Dim] | null { const [a, b] = (q.get("cross") ?? "").split(","), ok = (d?: string): d is Dim => DIMS.includes(d as Dim); return ok(a) && ok(b) && a !== b ? [a, b] : null; }
export const filterQuery = (f: Filter): string => DIMS.filter((d) => f[d]).map((d) => `&f_${d}=${encodeURIComponent(f[d]!)}`).join("");

/** The groups Google Analytics uses, for the sources we know. */
export function channelOf(raw: string | undefined | null): string {
  const s = cleanSource(raw);
  if (!s) return "Direct"; if (/^g-|^google-ad$/.test(s)) return "Paid search"; if (/^m-|^ad-[0-9a-f]{8}$/.test(s) || sourceName(s).includes(" · ") || /^\d{8,20}$/.test(s)) return "Paid social";
  if (s === "google-search" || s === "u-bing") return "Search"; if (s === "wa-chat" || /whatsapp/.test(s)) return "WhatsApp"; if (s === "instagram" || s === "link_in_bio" || /^u-(youtube|telegram|facebook|instagram|threads|x|twitter|linkedin)/.test(s)) return "Social";
  return /^l[0-9a-f]{10}$/.test(s) ? "Own links" : "Other sites";
}
/** "Android, Chrome" -> device, system and browser. Visits before 28 Dec 2026 have no browser. */
export function phoneParts(dv: string): { device: string; os: string; browser: string } {
  const [a = "", b = ""] = dv.split(", ");
  const os = a === "Computer" || !a ? "Not known" : a;
  return { device: /^(iPhone|Android)$/.test(a) ? "Phone" : /^(iPad|Android tablet)$/.test(a) ? "Tablet" : a ? "Computer" : "Not known", os, browser: b ? (/^(Instagram|Facebook|WhatsApp)$/.test(b) ? `${b} app` : b) : "Not known" };
}
/** Read from the browser's own name. Nothing that could tell two people apart. */
export function phoneOf(ua: string): string {
  const os = /iphone|ipod/i.test(ua) ? "iPhone" : /ipad/i.test(ua) ? "iPad" : /android/i.test(ua) ? (/mobile/i.test(ua) ? "Android" : "Android tablet") : /windows/i.test(ua) ? "Windows" : /mac os/i.test(ua) ? "Mac" : /cros/i.test(ua) ? "Chromebook" : /linux/i.test(ua) ? "Linux" : "Computer";
  const app = /instagram/i.test(ua) ? "Instagram" : /fban|fbav/i.test(ua) ? "Facebook" : /whatsapp/i.test(ua) ? "WhatsApp" : /samsungbrowser/i.test(ua) ? "Samsung Internet" : /opr\/|opera/i.test(ua) ? "Opera" : /edg/i.test(ua) ? "Edge" : /miuibrowser/i.test(ua) ? "Mi Browser" : /firefox|fxios/i.test(ua) ? "Firefox" : /; wv\)/i.test(ua) ? "Other app" : /chrome|crios/i.test(ua) ? "Chrome" : /safari/i.test(ua) ? "Safari" : "";
  return app ? `${os}, ${app}` : os;
}
