// NIGHTLIFEZ event list. Every night: public events of our 5 cities from pages that allow it, straight into the ONE list (KV "shop") that the website and WhatsApp read.
// Facts only (name, date, place, listed price, organiser). Our own photos and our own words. Finished events leave the list by themselves.
const UA = { "User-Agent": "Mozilla/5.0 (compatible; NightlifezBot/1.0; +https://nightlifez.com)", "Accept-Language": "en-IN,en" };
const CITY = { bangalore: "bengaluru", hyderabad: "hyderabad", chennai: "chennai", coimbatore: "coimbatore", kochi: "kochi" }, DAYS = 45, STALE = 3 * 864e5;
const REAL = [["bengaluru", /bengaluru|bangalore/i], ["hyderabad", /hyderabad|secunderabad/i], ["chennai", /chennai|mahabalipuram|\becr\b/i], ["coimbatore", /coimbatore/i], ["kochi", /kochi|cochin|ernakulam|kuzhupilly|cherai|kakkanad/i]];
const ist = (t = Date.now()) => new Date(t + 330 * 6e4).toISOString().slice(0, 16);
const slug = (s) => s.toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 70);
const text = (s) => String(s ?? "").replace(/&#x?[0-9a-f]+;|&[a-z]+;/gi, (m) => ({ "&amp;": "&", "&#39;": "'", "&#x27;": "'", "&quot;": '"', "&nbsp;": " ", "&#8217;": "'", "&rsquo;": "'" }[m.toLowerCase()] ?? " ")).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const get = async (u) => { try { const r = await fetch(u, { headers: UA, signal: AbortSignal.timeout(20000) }); return r.ok ? await r.text() : ""; } catch { return ""; } };
const events = (h) => { const out = [], walk = (x) => { if (Array.isArray(x)) x.forEach(walk); else if (x && typeof x === "object") { if (/Event$/.test(String(x["@type"]))) out.push(x); else Object.values(x).forEach((y) => y && typeof y === "object" && walk(y)); } }; for (const m of h.matchAll(/<script[^>]*ld\+json[^>]*>([\s\S]*?)<\/script>/g)) { try { walk(JSON.parse(m[1])); } catch { /* not ours to repair */ } } return out; };
async function pool(list, n, f) { const out = []; let i = 0; await Promise.all(Array.from({ length: n }, async () => { while (i < list.length) { const k = i++; out[k] = await f(list[k]); } })); return out; }
const SKIP = /\b(kids?|children|toddlers?|parenting|school|college|expo|exhibition|bridal|wedding|property|real estate|webinar|online|virtual|puja|pooja|temple|church|mass|satsang|bhajan|prayer|political|rally|conference|summit|exam|hackathon|job fair|recruitment|b2b|business|entrepreneurs?|founders?|startups?|networking|investors?|trading|certification|training|course|bootcamp|seminar|test event|upcoming event|marathon|escort|strip|swinger\w*|nude|erotic)\b/i;
const KINDS = [["nye", /new ?year|nye|\b2027\b|countdown/i], ["comedy", /comedy|stand ?-?up|improv|open mic/i], ["music", /concert|live music|\bgig\b|\bband\b|unplugged|sufi|qawwali|karaoke|music fest|live at|tribute|symphony|jazz/i], ["trips", /\btrek|trip\b|camping|\bcamp\b|getaway|sunrise|\bhike|kayak|safari/i], ["games", /board ?game|game night|quiz|trivia|mafia|werewolf|poker night/i], ["meet", /stranger|meet ?up|mixer|social|singles|speed dat|friends|bonding/i], ["fun", /workshop|class\b|painting|pottery|masterclass|tasting|craft|candle|baking|yoga|sound bath|festival|carnival|fair\b|market/i], ["club", /\bdj\b|techno|\bedm\b|\bclub|house music|afro|hip ?hop|bollywood|ladies night|\brave\b|after ?hours/i], ["party", /party|brunch|\bbash\b|fiesta|night|gala|celebration/i]];
const WORDS = { nye: "New Year's Eve party", comedy: "A night of stand-up comedy", music: "Live music on stage", trips: "A trip with a friendly group", games: "Games night, easy to join alone", meet: "Meet new people over a fun evening", fun: "Hands-on and fun, good to join alone", club: "Club night with music", party: "Party night with music" };
const price = (p) => Math.max(99, Math.round((p * 0.5) / 50) * 50 - 1); // the owner's rule: half of the listed price
function record(e, city, src, listed) {
  const n = text(e.name).slice(0, 90), start = String(e.startDate ?? ""), loc = e.location ?? {}, day = start.slice(0, 10), off = [e.offers].flat().filter(Boolean), p = listed ?? Math.min(...off.map((o) => Number(o.lowPrice || o.price)).filter((x) => x > 0));
  if (!n || !/^\d{4}-\d\d-\d\d$/.test(day)) return "date"; if (SKIP.test(n)) return "skip"; const kind = KINDS.find(([, r]) => r.test(n))?.[0] ?? "fun";
  if (off.some((o) => o.priceCurrency && o.priceCurrency !== "INR") || /online/i.test(String(e.eventAttendanceMode))) return "online";
  const local = /T\d\d:\d\d/.test(start) ? (/[+-]\d\d:?\d\d$|Z$/.test(start) ? ist(Date.parse(start)) : start.slice(0, 16)) : day, v = text(loc.name || loc.address?.streetAddress).split(",").slice(0, 2).join(",").slice(0, 60), by = text(e.organizer?.name).slice(0, 60);
  if (!v) return "place"; if (!(p > 1) || !Number.isFinite(p)) return "price";
  // the address decides the city: one event is often shown under several cities
  const where = JSON.stringify(loc), real = REAL.find(([, x]) => x.test(where))?.[0]; if (!real && kind !== "trips" && !/trip|trek|escape|getaway/i.test(n)) return "elsewhere";
  return { n, s: local.slice(0, 10), t: local.length > 10 && !local.endsWith("00:00") ? local.slice(11) : "", v, w: Math.round(p), c: kind === "nye" && !["2026-12-31", "2027-01-01"].includes(day) ? "party" : kind, ci: real ?? "bengaluru", by: /highape|eventbrite/i.test(by) ? "" : by, src };
}
export async function run(env, fresh) {
  const old = fresh ? {} : (await env.BOT.get("feed", "json")) ?? {}, now = Date.now(), today = ist(now), last = ist(now + DAYS * 864e5), links = [], seen = {};
  for (const c of ["bangalore", "hyderabad", "chennai"]) for (const path of ["", c === "bangalore" ? "/blr-activities" : "/best-nye-events-and-parties"]) for (const m of (await get(`https://highape.com/${c}${path}`)).matchAll(new RegExp(`/${c}/events/[a-z0-9-]+`, "g"))) links.push(["https://highape.com" + m[0], c, "h"]);
  for (const c of Object.keys(CITY)) for (const k of ["events", "nightlife", "music--events", "parties"]) for (const e of events(await get(`https://www.eventbrite.com/d/india--${c}/${k}/`))) { const n = text(e.name), d = String(e.startDate).slice(0, 10); if (e.url && !SKIP.test(n) && KINDS.some(([, r]) => r.test(n)) && d >= today.slice(0, 10) && d <= last.slice(0, 10) && /IN|India/.test(JSON.stringify(e.location?.address ?? ""))) links.push([String(e.url).split("?")[0], c, "e"]); }
  const todo = links.filter(([u]) => !seen[u] && (seen[u] = 1)), feed = {}; let read = 0;
  await pool(todo, 6, async ([u, c, k]) => {
    if (old[u] && now - old[u].at < STALE) { feed[u] = old[u]; return; }
    const h = await get(u); if (!h) { if (old[u]) feed[u] = old[u]; return; } read++;
    const e = events(h)[0], m = k === "h" ? h.match(/₹\s?([0-9][0-9,]{1,6})\s*onwards/) : null, x = e ? record(e, c, u, m ? Number(m[1].replace(/,/g, "")) : undefined) : "no data", r = typeof x === "string" ? null : x; feed[u] = { at: now, r, ...(r ? {} : { why: x }) };
  });
  // a source that is down for a night must not empty the site: what we know stays until its date
  if (todo.length < Object.keys(old).length * 0.5) for (const [u, x] of Object.entries(old)) feed[u] ??= x;
  const shop = await env.BOT.get("shop", "json"), had = new Map((shop.items ?? []).map((x) => [x.g ?? slug(x.n), x])), taken = {}, used = {}, same = new Set(), list = [];
  const pics = {}; for (const x of [...(shop.pics ?? []), ...(shop.items ?? []).map((x) => [x.c, x.i])]) (pics[x[0]] ??= []).includes(x[1]) || pics[x[0]].push(x[1]); const any = [...new Set(Object.values(pics).flat())];
  const hand = (await env.BOT.get("feed_hand", "json")) ?? []; // events typed in by us, for cities without an open list
  const good = [...hand, ...Object.values(feed).map((x) => x.r)].filter((r) => r && r.s + "T" + (r.t || "20:00") > today && r.s <= last.slice(0, 10)).sort((a, b) => (a.s + a.t + a.n).localeCompare(b.s + b.t + b.n));
  for (const r of good) {
    const id = `${slug(r.n).slice(0, 40)}|${r.s}`; if (same.has(id)) continue; same.add(id);
    let g = slug(r.n); if (taken[g]) g = `${g}-${r.ci}`; if (taken[g]) g = `${g}-${r.s.slice(5)}`; if (taken[g] || !g) continue; taken[g] = 1;
    const own = (pics[r.c] ?? any), i = had.get(g)?.i ?? own.reduce((a, b) => ((used[r.ci + b] ?? 0) * 100 + (used[b] ?? 0) < (used[r.ci + a] ?? 0) * 100 + (used[a] ?? 0) ? b : a)); used[i] = (used[i] ?? 0) + 1; used[r.ci + i] = (used[r.ci + i] ?? 0) + 1;
    list.push({ g, n: r.n, s: r.s, t: r.t, v: r.v, p: price(r.w), w: r.w, c: r.c, i, x: WORDS[r.c], ci: r.ci, ...(r.by ? { by: r.by } : {}) });
  }
  const count = (l, f) => l.reduce((a, x) => ((a[f(x)] = (a[f(x)] ?? 0) + 1), a), {}), sum = { at: today, links: todo.length, read, before: shop.items?.length ?? 0, now: list.length, city: count(list, (x) => x.ci), kind: count(list, (x) => x.c), left: count(Object.values(feed).filter((x) => x.why), (x) => x.why) };
  if (list.length < 20) return { ...sum, kept: "too few, the old list stays" };
  await env.BOT.put("feed", JSON.stringify(feed)); await env.BOT.put("shop", JSON.stringify({ ...shop, items: list, pics: Object.entries(pics).flatMap(([c, l]) => l.map((i) => [c, i])) }));
  // finished single events also leave our own list
  const ev = await env.BOT.get("events", "json"), keep = Array.isArray(ev) ? ev.filter((e) => e.venues || e.nightly || !e.start || e.start > today) : null; if (keep && keep.length < ev.length) { await env.BOT.put("events", JSON.stringify(keep)); sum.ownRemoved = ev.length - keep.length; }
  return sum;
}
export default {
  async scheduled(_, env, ctx) { ctx.waitUntil(run(env).then((r) => console.log("[feed]", JSON.stringify(r)), (e) => console.error("[feed]", String(e.stack ?? e)))); },
  async fetch(q, env) { return new URL(q.url).pathname === "/run-RUNKEY" ? Response.json(await run(env, true)) : new Response("", { status: 404 }); }
};
