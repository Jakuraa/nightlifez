/** What rings, and how. Used on the server and in the browser: no database here. */
export type Side = "ORG" | "TEAM";
export type Sound = "ring" | "cash" | "chime" | "bell" | "pop" | "none";
export const SOUNDS: [Sound, string][] = [["ring", "Phone ring"], ["cash", "Cash register"], ["chime", "Chime"], ["bell", "Bell"], ["pop", "Pop"], ["none", "No sound"]];
export interface KindRow { id: string; name: string; note: string; sound: Sound; power?: string }
/** power: who of the team hears it. Everything here can be switched off by each person. */
export const ORG_KINDS: KindRow[] = [
  { id: "sale", name: "Ticket sold", note: "Every booking, also free ones.", sound: "cash", power: "events" },
  { id: "reserve", name: "New reservation", note: "Rings again and again until you say yes or no.", sound: "ring", power: "events" },
  { id: "ask", name: "Somebody asks to join", note: "For events where you approve every guest.", sound: "bell", power: "events" },
  { id: "money", name: "Money", note: "Settlements and refunds.", sound: "chime", power: "money" },
  { id: "tip", name: "Tips to sell more", note: "What is missing on your event page. One a day at most.", sound: "pop", power: "events" },
  { id: "plan", name: "Autopilot", note: "What it will do and what needs your OK.", sound: "chime", power: "owner" }
];
export const TEAM_KINDS: KindRow[] = [
  { id: "sale", name: "Ticket sold", note: "Every sale on NIGHTLIFEZ.", sound: "cash", power: "orders" },
  { id: "organiser", name: "Organisers", note: "New organiser, papers to check, first event.", sound: "bell", power: "organisers" },
  { id: "money", name: "Money requests", note: "An organiser asks for his money, or an ad waits for you.", sound: "chime", power: "money" },
  { id: "report", name: "Problem reports", note: "Something does not work, or a bad listing.", sound: "bell", power: "reports" },
  { id: "plan", name: "Autopilot", note: "What it will do and what needs your OK.", sound: "chime", power: "intel" }
];
export const kindsOf = (s: Side) => (s === "ORG" ? ORG_KINDS : TEAM_KINDS);
export interface NotifySettings { on: Record<string, boolean>; sound: Record<string, Sound>; volume: number; /** keep ringing until every reservation has an answer */ again: boolean; vibrate: boolean; popup: boolean; quiet: { on: boolean; from: string; to: string }; /** reservations ring in the quiet hours too */ always: boolean; /** ISO time, or empty */ muted: string }
export const defaults = (side: Side): NotifySettings => ({ on: Object.fromEntries(kindsOf(side).map((k) => [k.id, true])), sound: Object.fromEntries(kindsOf(side).map((k) => [k.id, k.sound])), volume: 80, again: true, vibrate: true, popup: true, quiet: { on: false, from: "23:30", to: "09:00" }, always: true, muted: "" });
const HM = /^([01]\d|2[0-3]):[0-5]\d$/;
/** Keeps only what we know, whatever is sent. */
export function cleanSettings(side: Side, raw: unknown): NotifySettings {
  const d = defaults(side), r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>, on = (r.on ?? {}) as Record<string, unknown>, snd = (r.sound ?? {}) as Record<string, unknown>, q = (r.quiet ?? {}) as Record<string, unknown>, bool = (v: unknown, x: boolean) => (typeof v === "boolean" ? v : x), v = Number(r.volume);
  const m = String(r.muted ?? ""), t = Date.parse(m), max = Date.now() + 31 * 864e5;
  return { on: Object.fromEntries(Object.entries(d.on).map(([k, x]) => [k, bool(on[k], x)])), sound: Object.fromEntries(Object.entries(d.sound).map(([k, x]) => [k, SOUNDS.some(([s]) => s === snd[k]) ? (snd[k] as Sound) : x])), volume: Number.isFinite(v) && r.volume !== undefined ? Math.max(0, Math.min(100, Math.round(v))) : d.volume, again: bool(r.again, d.again), vibrate: bool(r.vibrate, d.vibrate), popup: bool(r.popup, d.popup), always: bool(r.always, d.always),
    quiet: { on: bool(q.on, false), from: HM.test(String(q.from)) ? String(q.from) : d.quiet.from, to: HM.test(String(q.to)) ? String(q.to) : d.quiet.to }, muted: Number.isFinite(t) && t > Date.now() ? new Date(Math.min(t, max)).toISOString() : "" };
}
/** May this kind make a noise now? Indian time. */
export function mayRing(s: NotifySettings, kind: string, now = Date.now()): boolean {
  if (!s.on[kind]) return false; if (s.muted && Date.parse(s.muted) > now) return false; if (!s.quiet.on || (kind === "reserve" && s.always)) return true;
  const t = new Date(now + 330 * 6e4).toISOString().slice(11, 16), { from, to } = s.quiet; return from <= to ? !(t >= from && t < to) : !(t >= from || t < to);
}
export interface Notice { id: number; kind: string; title: string; body: string; url: string; at: string }
export interface Waiting { id: string; event: string; when: string; name: string; phone: string; people: number; arrive: string; note: string; at: string }
export interface BellView { settings: NotifySettings; seen: number; items: Notice[]; waiting: Waiting[] }
