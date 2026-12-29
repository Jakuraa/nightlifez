// nightlifez-front: the one entrance for nightlifez.com, in the same account as everything else.
// Gives each address to the right program, and keeps copies of public pages and files near the visitor, so an ad opens at once.
const PAGE = /^\/(events\/[a-z0-9-]{2,90}|c\/[a-z-]{2,40}(\/events)?)$/, FILE = /^\/(_next\/static|brand|icons|art|qr|i)\//, DROP = /^(utm_[a-z]+|fbclid|me|k|igsh|gclid)$/;
const FRESH = 45, OLD = 180, SAVE = 86400; // seconds: a copy older than FRESH is shown once more while a new one is made; older than OLD only when the website itself does not answer
const LIGHT = /^\/(i\/WEB[A-Z]{2,10}-1\.jpg|order|hit)$/;
const TO = { "nightlifez.com": "PORTAL", "www.nightlifez.com": "SITE", "beta.nightlifez.com": "PORTAL", "partner.nightlifez.com": "PORTAL", "pass.nightlifez.com": "PASS", "pay.nightlifez.com": "BOT" };
// addresses that only lead to another one
const MOVED = { "partners.nightlifez.com": (u) => `https://partner.nightlifez.com${u.pathname}${u.search}`, "admin.nightlifez.com": (u) => `https://nightlifez.com${/^\/(admin|api|account)(\/|$)/.test(u.pathname) ? u.pathname + u.search : "/admin"}`, "demo.nightlifez.com": () => "https://nightlifez.com/" };
const INNER = ["x-gate-key", "x-nz-host", "x-nz-cf", "x-nz-ip", "x-forwarded-host", "x-forwarded-for", "x-real-ip", "cf-worker"];
export default {
  async fetch(request, env, ctx) {
    const u = new URL(request.url); if (u.protocol === "http:") { u.protocol = "https:"; return Response.redirect(u.href, request.method === "GET" || request.method === "HEAD" ? 301 : 308); }
    const go = MOVED[u.hostname]; if (go) return new Response(null, { status: request.method === "GET" || request.method === "HEAD" ? 302 : 307, headers: { location: go(u), "cache-control": "no-store" } });
    const site = u.hostname === "nightlifez.com" || u.hostname === "beta.nightlifez.com", get = request.method === "GET" && !request.headers.has("range") && !request.headers.has("authorization");
    const file = get && FILE.test(u.pathname), key = new URL(u);
    for (const k of [...key.searchParams.keys()]) if (DROP.test(k)) key.searchParams.delete(k);
    // an ad that opens with Meta's own number must reach the site, which sends it to its own page
    const page = get && site && PAGE.test(u.pathname) && !key.search && !request.headers.has("rsc") && !/^\d+$/.test(u.searchParams.get("utm_content") ?? "") && /text\/html|\*\/\*/.test(request.headers.get("accept") ?? "*/*");
    if (!file && !page) return safe(request, env, u, get && site);
    // program files have their own number in the name: they stay after a release, so a page that is still open on a phone goes on working
    if (!u.pathname.startsWith("/_next/static/")) key.searchParams.set("_v", env.V ?? "1"); const id = new Request(key.toString()), store = caches.default;
    const hit = await store.match(id).catch(() => null);
    if (file) { if (hit) return hit; const r = await twice(() => pass(request, env, u)); if (r.status === 200 && /max-age=[1-9]/.test(r.headers.get("cache-control") ?? "") && !r.headers.has("set-cookie")) ctx.waitUntil(store.put(id, r.clone()).catch(() => 0)); return r; }
    const age = hit ? (Date.now() - Number(hit.headers.get("x-at"))) / 1000 : 1e9;
    const renew = async () => { const r = await twice(() => pass(new Request(u.origin + u.pathname, { headers: clean(request.headers) }), env, u, true)); if (r.status !== 200 || r.headers.has("set-cookie") || !/text\/html/.test(r.headers.get("content-type") ?? "")) return r; const h = new Headers(r.headers); h.set("cache-control", `public, max-age=${SAVE}`); h.set("x-at", String(Date.now())); const body = await r.arrayBuffer(); await store.put(id, new Response(body, { status: 200, headers: h })).catch(() => 0); return new Response(body, { status: 200, headers: h }); };
    if (hit && age < OLD) { if (age > FRESH) ctx.waitUntil(renew().catch(() => 0)); return show(hit, "near"); }
    const r = await renew(); return r.status === 200 ? show(r, "new") : r.status >= 500 ? (hit ? show(hit, "kept") : sorry()) : r;
  },
};
/** Asks once more when the website does not answer. Only for reading, never for a booking. */
const twice = async (f) => { const a = await f().catch(() => null); if (a && a.status < 500) return a; await new Promise((ok) => setTimeout(ok, 300)); return f().catch(() => new Response("", { status: 503 })); };
/** Everything that is not kept near the visitor. A page that cannot be made shows a kind word and opens again by itself. */
async function safe(request, env, u, get) {
  if (!get || u.pathname.startsWith("/api/")) return pass(request, env, u); const r = await twice(() => pass(request, env, u)); if (r.status < 500 || r.headers.get("content-type")?.includes("json")) return r;
  return !/^\/api\//.test(u.pathname) && !request.headers.has("rsc") && /text\/html/.test(request.headers.get("accept") ?? "") ? sorry() : r;
}
const sorry = () => new Response('<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="refresh" content="4"><title>One moment | NIGHTLIFEZ</title><body style="margin:0;display:grid;place-items:center;min-height:100vh;background:#0b0d14;color:#fff;font:600 18px system-ui;text-align:center"><main><p style="font-size:26px;font-weight:800;margin:0 0 8px">One moment, please</p><p style="opacity:.75;margin:0">The page opens by itself.</p></main></body></html>', { status: 503, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "retry-after": "4" } });
const show = (r, from) => { const h = new Headers(r.headers); h.set("cache-control", "public, max-age=0, must-revalidate"); h.delete("x-at"); h.set("x-copy", from); return new Response(r.body, { status: r.status, headers: h }); };
const clean = (h) => { const o = new Headers(); for (const k of ["accept", "accept-encoding", "accept-language", "user-agent"]) if (h.get(k)) o.set(k, h.get(k)); return o; };
function pass(request, env, u, bare) {
  const h = new Headers(request.headers), to = env[u.hostname === "nightlifez.com" && LIGHT.test(u.pathname) ? "SITE" : TO[u.hostname]]; if (!to) return new Response("not found", { status: 404 });
  for (const k of INNER) h.delete(k); h.set("host", u.hostname); if (bare) h.delete("cf-connecting-ip");
  return to.fetch(new Request(`https://${u.hostname}${u.pathname}${bare ? "" : u.search}`, { method: request.method, headers: h, body: request.body, redirect: "manual", ...(bare ? {} : { cf: request.cf }) }));
}
