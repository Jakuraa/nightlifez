/**
 * The one shop: the WhatsApp assistant's Durable Object works out price, stock and orders for every site.
 * This site only (1) publishes organisers' events into the shared list, (2) passes a buyer's choice on,
 * (3) reads paid orders back. In production this runs over Cloudflare bindings, with no public endpoint.
 */
export interface ShopEvent {
  slug: string; n: string; s: string; t: string; e: string; p: number; tp: number; org: string; oid: string; eid: string;
  types?: { id: string; n: string; p: number; tp: number; cap: number; ad: number; min?: number; max?: number; /** selling time, Indian time */ f?: string; u?: string; /** opens when this type is sold out */ af?: string; hid?: true; x?: string }[];
  /** booking closes (else at the start) */ cl?: string; /** only by link */ un?: true; qs?: Question[]; /** has discount codes */ cd?: true; /** message that comes with the pass */ nt?: string;
  cap: number; v: string; a: string; c: string; ci: string; img: string | null; x: string;
}
export interface ShopNight { id: string; d: string; p: number; left: number; door?: boolean; ask?: boolean; v?: string; a?: string; m?: string }
/** One kind of ticket of an organiser event. ad = how many people one ticket lets in. */
export interface TicketType { id: string; n: string; p: number; tp: number; ad: number; left: number; st?: "on" | "soon" | "over" | "after"; min?: number; max?: number; f?: string; u?: string; af?: string; x?: string; /** price before the code */ full?: number; hid?: true }
/** A question the organiser asks in the booking form. o = the answers to choose from. */
export interface Question { id: string; q: string; must?: boolean; o?: string[] }
/** k: P = percent, R = rupees off one ticket. ty = only these ticket types. */
export interface ShopCode { c: string; k: "P" | "R"; v: number; max?: number; u?: string; ty?: string[] }
export interface ShopItem {
  id: string; slug: string; name: string; cat: string; pic: string | null; img?: string | null; price: number; was?: number; unit?: string; fix?: number;
  ask?: boolean; date: string; d?: string; iso?: string; place: string; what: string; left?: number; nights?: ShopNight[]; hidden?: boolean; org?: string;
  tp?: number; oid?: string; eid?: string; start?: string; city?: string; town?: string; by?: string; theme?: string; speed?: boolean; test?: boolean; pass?: boolean; types?: TicketType[]; qs?: Question[]; codes?: boolean;
}
export interface PaidOrder {
  code: string; name: string; when: string; iso: string; place: string; qty: number; total: number; tickets?: number; fee?: number; oid?: string; eid?: string;
  buyer: string; age: number | null; gender: string; wa: string | null; paidAt: number; pass?: string; proof?: string; test?: boolean; tid?: string; tn?: string; admits?: number; src?: string; kind?: "ad"; adId?: string; promo?: string; off?: number; ans?: { q: string; a: string }[];
}
/** Every order of the last weeks, paid or not (for the visitor steps). */
export interface AnyOrder { code: string; slug: string; name: string; cat?: string; qty: number; total: number; status: string; buyer: string; at: number; paidAt?: number; wa: string | null; src?: string; test?: boolean; oid?: string; age?: number | null; gender?: string; /** the organiser's part, without our fee */ tickets?: number; tn?: string; kind?: "ad"; eid?: string; promo?: string }
export interface PlaceInput { slug: string; night?: string | null; type?: string; qty: number; buyer: string; age: number; gender: string; total: number; ip: string; tel?: string; chat?: string; src?: string; promo?: string; ans?: Record<string, string> }
export type PlaceResult = { code: string; total: number; sent?: boolean; end?: string } | { error: string; reload?: boolean; field?: string };
export interface ShopBridge {
  list(): Promise<ShopItem[]>;
  place(o: PlaceInput & { web: true }): Promise<PlaceResult>;
  paidSince(ts: number): Promise<PaidOrder[]>;
  publish(items: ShopEvent[]): Promise<void>;
  publishCodes(codes: Record<string, ShopCode[]>): Promise<void>;
  code(o: { slug: string; code: string; ip: string }): Promise<{ code: string; types: TicketType[] } | { error: string }>;
  placeAd(o: { id: string; oid: string; org: string; name: string; total: number }): Promise<{ code: string; total: number } | { error: string }>;
  /** Phone number for a login link the assistant sent, or null. Works once. */
  redeemLogin(token: string): Promise<string | null>;
  /** The same with the phone number and the 6 digits from the chat (for a computer). */
  redeemCode(wa: string, code: string): Promise<string | null>;
  orders(): Promise<AnyOrder[]>;
}
/** One phone on one day: a random number, never a name or a phone number. */
export interface Visit { d: string; v: string; t: number; l: number; s: string; ct: string; dv: string; n: number; p: string[]; f?: 1; fp?: string; w?: 1; o?: string[]; /** counted with time on the site */ m?: 1; /** came back on another day */ r?: 1; /** active seconds */ a?: number; /** deepest scroll, % */ sc?: number; /** started typing in the form */ ty?: 1; /** last thing the form asked for */ er?: string; /** last field touched */ fl?: string; /** ms until the main picture was visible */ ld?: number; net?: string }
/** A visitor's step: [seconds ago, what, page, detail]. */
export type Step = [number, "view" | "tap" | "form" | "field" | "err" | "night" | "qty" | "wa" | "back", string, string?];
export interface StepGroup { v: string; s: string; ct: string; dv: string; p: string; ev: Step[]; r?: 1; sec?: number; sc?: number; ld?: number; net?: string }
/** The visitor counter lives in the assistant's storage, so nightlifez.com keeps one history whichever site is on it. */
export interface Counter {
  hit(k: string): Promise<void>;
  visit(o: { v: string; e: string; s?: string; ct?: string; dv?: string; p?: string; code?: string; m?: 1; r?: 1; sec?: number; sc?: number; er?: string }): Promise<void>;
  steps(o: StepGroup): Promise<void>;
  visits(days: string[]): Promise<Visit[]>;
  story(d: string, v: string): Promise<{ visit: Visit | null; steps: (string | number)[][] }>;
  hits(): Promise<Record<string, Record<string, number>>>;
}
export interface Notes { notes(): Promise<{ t: number; x: string }[]> }

let testBridge: ShopBridge | null = null;
export function setShopBridgeForTests(b: ShopBridge | null): void { testBridge = b; }

interface Env {
  CHAT?: { idFromName(n: string): unknown; get(id: unknown): ShopBridge & Counter & Notes };
  BOT?: { put(k: string, v: string): Promise<void>; get(k: string): Promise<string | null> };
}
function cloudflareEnv(): Env | null {
  const store = (globalThis as unknown as Record<symbol, { env?: Env } | undefined>)[Symbol.for("__cloudflare-context__")];
  return store?.env?.CHAT && store.env.BOT ? store.env : null;
}

export function getShopBridge(): ShopBridge | null {
  if (testBridge) return testBridge;
  const env = cloudflareEnv();
  if (env) {
    const shop = env.CHAT!.get(env.CHAT!.idFromName("__shop"));
    return {
      list: () => shop.list(),
      place: (o) => shop.place(o),
      paidSince: (ts) => shop.paidSince(ts),
      redeemLogin: (t) => shop.redeemLogin(t),
      redeemCode: (wa, c) => shop.redeemCode(wa, c),
      orders: () => shop.orders(),
      publish: async (items) => { await env.BOT!.put("orgshop", JSON.stringify(items)); },
      publishCodes: async (codes) => { await env.BOT!.put("orgcodes", JSON.stringify(codes)); },
      code: (o) => shop.code(o),
      placeAd: (o) => shop.placeAd(o)
    };
  }
  const url = process.env.NIGHTLIFEZ_SHOP_DEV_URL?.trim(); // local development only
  if (url && /^http:\/\/(127\.0\.0\.1|localhost):/.test(url)) {
    const call = async <T>(m: string, body: unknown): Promise<T> => (await fetch(`${url}/${m}`, { method: "POST", body: JSON.stringify(body ?? null) })).json() as Promise<T>;
    return { list: () => call("list", null), place: (o) => call("place", o), paidSince: (ts) => call("paidSince", ts), publish: (i) => call("publish", i), redeemLogin: (t) => call("redeemLogin", t), redeemCode: (wa, c) => callBot("__shop", "redeemCode", wa, c), orders: () => call("orders", null), publishCodes: (c) => call("codes", c), code: (o) => callBot("__shop", "code", o), placeAd: (o) => callBot("__shop", "placeAd", o) };
  }
  return null;
}
/** The real domain and the test address are counted apart, so tests never change the real numbers. */
export const counterName = (host: string | null) => { const h = (host ?? "").split(":")[0]!; return /^(www\.)?nightlifez\.com$/.test(h) ? "__web" : h === "partner.nightlifez.com" ? "__web_org" : "__web_beta"; };
/** Organisers work on partner.nightlifez.com, their buyers visit nightlifez.com. */
export const buyersHost = (host: string | null) => (/^(partner|admin|www)\.nightlifez\.com$/.test((host ?? "").split(":")[0]!) ? "nightlifez.com" : host);
let testCounter: (Counter & Notes) | null = null;
export function setCounterForTests(c: (Counter & Notes) | null): void { testCounter = c; }
function objectOf(name: string): (Counter & Notes) | null {
  if (testCounter) return testCounter;
  const env = cloudflareEnv();
  if (env) return env.CHAT!.get(env.CHAT!.idFromName(name));
  const url = process.env.NIGHTLIFEZ_SHOP_DEV_URL?.trim();
  if (!url || !/^http:\/\/(127\.0\.0\.1|localhost):/.test(url)) return null;
  const call = async <T>(m: string, ...a: unknown[]): Promise<T> => (await fetch(`${url}/object`, { method: "POST", body: JSON.stringify({ name, m, a }) })).json() as Promise<T>;
  return { hit: (k) => call("hit", k), visit: (o) => call("visit", o), steps: (o) => call("steps", o), story: (d, v) => call("story", d, v), visits: (d) => call("visits", d), hits: () => call("hits"), notes: () => call("notes") };
}
const devKv = new Map<string, string>();
/** Small notes that must be read without the database. On a developer's computer they live in memory. */
export async function kvGet(k: string): Promise<string> { const e = cloudflareEnv(); return e ? (await e.BOT!.get(k)) ?? "" : devKv.get(k) ?? ""; }
export async function kvPut(k: string, v: string): Promise<void> { const e = cloudflareEnv(); if (e) await e.BOT!.put(k, v); else devKv.set(k, v); }
/** One call to an object of the assistant: "__leads", "__asks", "__shop", "__log", "__ads" or a customer's number. Server only. */
export async function callBot<T>(name: string, method: string, ...args: unknown[]): Promise<T> {
  const env = cloudflareEnv();
  if (env) { const o = env.CHAT!.get(env.CHAT!.idFromName(name)) as unknown as Record<string, (...a: unknown[]) => Promise<T>>; return o[method]!(...args); }
  const url = process.env.NIGHTLIFEZ_SHOP_DEV_URL?.trim();
  if (!url || !/^http:\/\/(127\.0\.0\.1|localhost):/.test(url)) throw new Error("WhatsApp is not connected here.");
  const r = await fetch(`${url}/object`, { method: "POST", body: JSON.stringify({ name, m: method, a: args }) }), j = (await r.json()) as T & { error?: string };
  if (!r.ok) throw new Error(j?.error ?? "The assistant did not answer."); return j;
}
export const getCounter = (host: string | null): Counter | null => objectOf(counterName(host));
export const getOwnerNotes = async () => (await objectOf("__asks")?.notes().catch(() => [])) ?? [];

export function requireShopBridge(): ShopBridge {
  const b = getShopBridge();
  if (!b) throw new Error("Booking is not connected right now. Please try again in a minute.");
  return b;
}
