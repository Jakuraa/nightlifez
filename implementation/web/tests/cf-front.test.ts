import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore plain JavaScript worker
import front from "../cloudflare/front/worker.mjs";

const kept = new Map<string, Response>(); let calls = 0, answer: () => Response | Promise<Response> = () => new Response("x");
(globalThis as unknown as { caches: unknown }).caches = { default: { match: async (r: Request) => kept.get(r.url)?.clone(), put: async (r: Request, x: Response) => void kept.set(r.url, x) } };
const to = { fetch: async () => { calls++; return answer(); } }, env = { V: "1", PORTAL: to, SITE: to, PASS: to, BOT: to }, wait: Promise<unknown>[] = [], ctx = { waitUntil: (p: Promise<unknown>) => void wait.push(p) };
const get = (p: string, h: Record<string, string> = { accept: "text/html" }, method = "GET", V = "1"): Promise<Response> => front.fetch(new Request(`https://nightlifez.com${p}`, { headers: h, method, redirect: "manual" }), { ...env, V }, ctx);
const html = () => new Response("<p>page</p>", { headers: { "content-type": "text/html" } });
beforeEach(() => { kept.clear(); calls = 0; });
test("a page stays readable when the website behind it fails", async () => {
  answer = html; assert.equal((await get("/events/abc")).headers.get("x-copy"), "new"); const k = [...kept.keys()][0]!, h = new Headers(kept.get(k)!.headers); h.set("x-at", String(Date.now() - 3600e3)); kept.set(k, new Response("<p>old</p>", { headers: h }));
  answer = () => new Response("bad", { status: 500 }); const r = await get("/events/abc"); assert.equal(r.status, 200); assert.equal(r.headers.get("x-copy"), "kept"); assert.equal(await r.text(), "<p>old</p>");
});
test("without a copy it asks twice, then shows a page that opens again by itself", async () => {
  answer = () => { throw new Error("down"); }; const r = await get("/events/new-one"); assert.equal(calls, 2); assert.equal(r.status, 503); assert.match(await r.text(), /opens by itself/); assert.equal((await get("/account")).status, 503);
  let n = 0; answer = () => (n++ ? html() : new Response("", { status: 502 })); assert.equal((await get("/account")).status, 200, "one hiccup is not seen");
});
test("a booking is sent once only, and an answer of the API goes through as it is", async () => {
  answer = () => new Response('{"error":"x"}', { status: 503, headers: { "content-type": "application/json" } }); assert.equal((await get("/api/market/order", {}, "POST")).status, 503); assert.equal(calls, 1); await get("/api/market/me"); assert.equal(calls, 2);
});
test("program files live on after a release, pages do not", async () => {
  answer = () => new Response("js", { headers: { "cache-control": "public, max-age=31536000" } }); await get("/_next/static/chunks/a.js"); await Promise.all(wait); answer = () => new Response("", { status: 404 }); assert.equal((await get("/_next/static/chunks/a.js", {}, "GET", "2")).status, 200);
  answer = html; await get("/events/z"); calls = 0; await get("/events/z", { accept: "text/html" }, "GET", "2"); assert.equal(calls, 1);
});
