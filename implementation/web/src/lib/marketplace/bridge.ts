/**
 * The one shop: the WhatsApp assistant's Durable Object works out price, stock and orders for every site.
 * This site only (1) publishes organisers' events into the shared list, (2) passes a buyer's choice on,
 * (3) reads paid orders back. In production this runs over Cloudflare bindings, with no public endpoint.
 */
export interface ShopEvent {
  slug: string; n: string; s: string; t: string; e: string; p: number; tp: number; org: string; oid: string; eid: string;
  cap: number; v: string; a: string; c: string; img: string | null; x: string;
}
export interface ShopNight { id: string; d: string; p: number; left: number; door?: boolean; ask?: boolean; v?: string; a?: string; m?: string }
export interface ShopItem {
  id: string; slug: string; name: string; cat: string; pic: string | null; img?: string | null; price: number; was?: number; unit?: string; fix?: number;
  ask?: boolean; date: string; d?: string; iso?: string; place: string; what: string; left?: number; nights?: ShopNight[]; hidden?: boolean; org?: string;
  tp?: number; oid?: string; eid?: string; start?: string;
}
export interface PaidOrder {
  code: string; name: string; when: string; iso: string; place: string; qty: number; total: number; tickets?: number; fee?: number; oid?: string; eid?: string;
  buyer: string; age: number | null; gender: string; wa: string | null; paidAt: number; pass?: string; proof?: string; test?: boolean;
}
export interface PlaceInput { slug: string; night?: string | null; qty: number; buyer: string; age: number; gender: string; total: number; ip: string }
export type PlaceResult = { code: string; total: number } | { error: string; reload?: boolean };
export interface ShopBridge {
  list(): Promise<ShopItem[]>;
  place(o: PlaceInput & { web: true }): Promise<PlaceResult>;
  paidSince(ts: number): Promise<PaidOrder[]>;
  publish(items: ShopEvent[]): Promise<void>;
  /** Phone number for a login link the assistant sent, or null. Works once. */
  redeemLogin(token: string): Promise<string | null>;
}

let testBridge: ShopBridge | null = null;
export function setShopBridgeForTests(b: ShopBridge | null): void { testBridge = b; }

interface Env {
  CHAT?: { idFromName(n: string): unknown; get(id: unknown): ShopBridge };
  BOT?: { put(k: string, v: string): Promise<void> };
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
      publish: async (items) => { await env.BOT!.put("orgshop", JSON.stringify(items)); }
    };
  }
  const url = process.env.NIGHTLIFEZ_SHOP_DEV_URL?.trim(); // local development only
  if (url && /^http:\/\/(127\.0\.0\.1|localhost):/.test(url)) {
    const call = async <T>(m: string, body: unknown): Promise<T> => (await fetch(`${url}/${m}`, { method: "POST", body: JSON.stringify(body ?? null) })).json() as Promise<T>;
    return { list: () => call("list", null), place: (o) => call("place", o), paidSince: (ts) => call("paidSince", ts), publish: (i) => call("publish", i), redeemLogin: (t) => call("redeemLogin", t) };
  }
  return null;
}
export function requireShopBridge(): ShopBridge {
  const b = getShopBridge();
  if (!b) throw new Error("Booking is not connected right now. Please try again in a minute.");
  return b;
}
