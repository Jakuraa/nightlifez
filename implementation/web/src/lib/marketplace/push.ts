import crypto from "node:crypto";
import { db } from "./organisers.ts";
import { openJson, sealJson } from "./seal.ts";

/** Notifications on the phone, also when the app is closed. The message itself is not sent through Google or Apple: the phone only gets a knock and then reads the news from us. */
type Jwk = { kty: string; crv: string; x: string; y: string; d: string };
const KEY = "push_key", b64 = (b: ArrayBuffer | Uint8Array | string) => Buffer.from(b as Uint8Array).toString("base64url");
let kept: Jwk | null = null;
/** Our own key pair. Made once by the server, stored sealed, never shown. */
async function keys(): Promise<Jwk> {
  if (kept) return kept;
  const pool = await db(), read = async () => (await pool.query("SELECT value FROM market_settings WHERE key = $1", [KEY])).rows[0]?.value as string | undefined; let v = await read();
  if (!v) {
    const p = (await crypto.webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair, k = (await crypto.webcrypto.subtle.exportKey("jwk", p.privateKey)) as Jwk;
    await pool.query("INSERT INTO market_settings (key, value) VALUES ($1,$2) ON CONFLICT (key) DO NOTHING", [KEY, sealJson({ kty: k.kty, crv: k.crv, x: k.x, y: k.y, d: k.d }, KEY)]); v = (await read())!;
  }
  return (kept = openJson<Jwk>(v, KEY));
}
export async function publicKey(): Promise<string> { const k = await keys(); return b64(Buffer.concat([Buffer.from([4]), Buffer.from(k.x, "base64url"), Buffer.from(k.y, "base64url")])); }

/** Only the real push services of the phones, so our server can never be made to call another address. */
export function pushHost(endpoint: string): boolean {
  try { const u = new URL(endpoint); return u.protocol === "https:" && !u.port && !u.username && (/^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com)$/.test(u.hostname) || /^[a-z0-9-]+\.(push\.apple\.com|notify\.windows\.com)$/.test(u.hostname)); } catch { return false; }
}
export async function saveSub(userId: string | null, kind: "TEAM" | "USER", endpoint: unknown, device: string): Promise<void> {
  if (typeof endpoint !== "string" || endpoint.length > 800 || !pushHost(endpoint)) throw new Error("This browser cannot get notifications.");
  const pool = await db();
  await pool.query("INSERT INTO push_subs (id, user_id, kind, endpoint, device) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (endpoint) DO UPDATE SET user_id = COALESCE($2, push_subs.user_id), kind = $3, device = $5, fails = 0", [`ps_${crypto.randomUUID().slice(0, 12)}`, userId, kind, endpoint, device.slice(0, 80)]);
  if (userId) await pool.query("DELETE FROM push_subs WHERE user_id = $1 AND id NOT IN (SELECT id FROM push_subs WHERE user_id = $1 ORDER BY created_at DESC LIMIT 10)", [userId]);
}
export async function dropSub(userId: string, endpoint: unknown): Promise<void> { await (await db()).query("DELETE FROM push_subs WHERE user_id = $1 AND endpoint = $2", [userId, String(endpoint ?? "")]); }

let send: typeof fetch = (...a) => fetch(...a);
export function setPushFetchForTests(f: typeof fetch | null): void { signs.clear(); send = f ?? ((...a) => fetch(...a)); }
const signs = new Map<string, { t: number; v: string }>();
/** One signature for each push service is good for hours: many phones, one calculation. */
async function signed(origin: string): Promise<string> {
  const now = Date.now(), have = signs.get(origin); if (have && now - have.t < 36e5) return have.v;
  const k = await keys(), pub = await publicKey(), head = b64(Buffer.from(JSON.stringify({ typ: "JWT", alg: "ES256" }))), body = b64(Buffer.from(JSON.stringify({ aud: origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: "https://nightlifez.com" })));
  const key = await crypto.webcrypto.subtle.importKey("jwk", { ...k, ext: true }, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]), sign = await crypto.webcrypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, Buffer.from(`${head}.${body}`)), v = `vapid t=${head}.${body}.${b64(sign)}, k=${pub}`; signs.set(origin, { t: now, v }); return v;
}
async function knock(endpoint: string): Promise<number> {
  const r = await send(endpoint, { method: "POST", redirect: "manual", headers: { TTL: "86400", Urgency: "high", "Content-Length": "0", Authorization: await signed(new URL(endpoint).origin) }, signal: AbortSignal.timeout(5000) }); return r.status;
}
/** Twenty phones at a time. */
export async function knockAll(subs: { id: string; endpoint: string }[]): Promise<number> {
  const pool = await db(), ok: string[] = [], gone: string[] = [], bad: string[] = [];
  for (let i = 0; i < subs.length; i += 20) await Promise.all(subs.slice(i, i + 20).map(async (s) => { const st = await knock(s.endpoint).catch(() => 0); (st >= 200 && st < 300 ? ok : st === 404 || st === 410 ? gone : bad).push(s.id); }));
  if (ok.length) await pool.query("UPDATE push_subs SET fails = 0, last_ok_at = NOW() WHERE id = ANY($1::text[])", [ok]); if (gone.length) await pool.query("DELETE FROM push_subs WHERE id = ANY($1::text[])", [gone]); if (bad.length) await pool.query("UPDATE push_subs SET fails = fails + 1 WHERE id = ANY($1::text[])", [bad]); return ok.length;
}
/** Knocks on every phone of these people; what it shows there, the phone asks us by itself, so one phone can serve an organiser and an admin. A phone that is gone is forgotten. Never throws: a notification must not stop the work. */
export async function pushTo(kind: "TEAM" | "USER", userIds: string[]): Promise<number> {
  try {
    if (!userIds.length) return 0; const pool = await db(), subs = (await pool.query("SELECT id, endpoint FROM push_subs WHERE user_id = ANY($1::text[]) ORDER BY (kind = $2) DESC LIMIT 60", [userIds, kind])).rows as { id: string; endpoint: string }[];
    return await knockAll(subs);
  } catch (e) { console.error("[push]", e instanceof Error ? e.message : e); return 0; }
}
