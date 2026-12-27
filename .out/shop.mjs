// The ONE list. nightlifez.com and the WhatsApp assistant both read this, so names, prices, places and stock can never differ.
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const ist = (d = new Date()) => new Date(d.getTime() + 330 * 6e4).toISOString().slice(0, 16);
export const dayOf = (d) => { const x = new Date(d.slice(0, 10) + "T00:00:00Z"); return `${DAYS[x.getUTCDay()]} ${x.getUTCDate()} ${MON[x.getUTCMonth()]}`; };
const hour = (s) => { const h = Number(s.slice(11, 13)), m = s.slice(14, 16); return `${h % 12 || 12}${m === "00" ? "" : ":" + m} ${h < 12 ? "AM" : "PM"}`; };
export const slug = (s) => s.toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80);
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const KNOWN = { SPEED: ["meet", "WEBBEBAGBJI"], FEVERFRI: ["club", "WEBBGFFAFAD"], DOPASUN: ["club", "WEBCJGFAEDC"], LASTDOSE: ["club", "WEBCJEBGEHA"], TWINXMAS: ["party", "WEBDFFDFFHG"], SOCIALSAT: ["meet", "WEBDDCCCEEE"], CAMPCON: ["meet", "WEBCEADJDEI"], WEREWOLF: ["games", "WEBBIDJFECG"], BOTCSUN: ["games", "WEBGCBIBDE"], GOKARNA: ["trips", "WEBDBFFGHB"] };
const guess = (e) => /trip|trek|beach/i.test(e.name + e.what) ? "trips" : /club|dj/i.test(e.what) ? "club" : /game/i.test(e.what) ? "games" : /party/i.test(e.name + e.what) ? "party" : "meet";
const MAX = 4; // passes in one order

// st: { sold: {key: n}, held: {key: n}, conf: {key: {place, cap}}, caps: {meet, pass, event} }
export function build(events, shop, st, now = ist()) {
  const out = [], left = (key, kind) => Math.max(0, (st.conf[key]?.cap ?? st.caps?.[kind] ?? { meet: 24, pass: 20, event: 10 }[kind]) - (st.sold[key] ?? 0) - (st.held[key] ?? 0));
  let speed = null, n = 0;
  for (const e of events ?? []) {
    if (e.hold) continue;
    if (e.venues) {
      const nights = [], add = (id, d, v, area, p) => nights.push({ id, d: dayOf(d) + (area ? `, ${area}` : ""), v: v.name, a: v.addr, m: v.map, u: v.until ?? e.until, p, key: "speed|" + id, left: left("speed|" + id, "meet"), door: p !== e.price, venue: v });
      const today = now.slice(0, 10);
      for (const [k, d] of Object.entries(e.door ?? {})) { const v = k === "KORA" ? e.venues[d] : e.extra?.[d + "|" + k]; if (v && d === today) add(k === "KORA" ? d : `${d}:${k}`, d, v, k === "KORA" ? "" : v.area, e.walkin); }
      for (const d of e.dates) if (now < d + "T17:00") {
        if (e.venues[d]) add(d, d, e.venues[d], "", e.price);
        for (const [k, v] of Object.entries(e.extra ?? {})) if (k.startsWith(d + "|")) add(`${d}:${k.split("|")[1]}`, d, v, v.area, e.price);
      }
      if (nights.length) { speed = nights; out.push({ id: e.id, slug: slug(e.name), name: e.name, cat: "meet", pic: KNOWN[e.id]?.[1], price: e.price, was: e.walkin, nights, date: `Every night, next ${nights[0].d}`, place: "Koramangala, Bengaluru", what: "Five minutes with one person, then a new face. Come alone, that is the whole idea.", key: "0", speed: true }); }
    } else if (!e.nightly && now < e.start) {
      const s = slug(e.name), k = `${s}|${e.start.slice(0, 10)}`;
      out.push({ id: e.id, slug: s, name: e.name, cat: KNOWN[e.id]?.[0] ?? guess(e), pic: KNOWN[e.id]?.[1] ?? null, price: e.price, was: e.usual > e.price ? e.usual : 0, date: `${dayOf(e.start)} · ${hour(e.start)}`, d: dayOf(e.start), iso: e.start.slice(0, 10), place: cap(e.area), what: cap(e.what) + ".", key: e.start, start: e.start, stock: k, left: left(k, "event"), hidden: !!e.test, test: !!e.test });
    }
  }
  const free = [...Array(9)].map((_, i) => ist(new Date(Date.parse(now + ":00+05:30") + i * 864e5)).slice(0, 10)).filter((d) => now < d + "T17:00").slice(0, 6);
  for (const x of shop?.passes ?? []) {
    if (x.as && !speed) continue;
    const s = slug(x.n), nights = x.as ? speed.filter((y) => !y.door).map((y) => ({ ...y, p: x.p })) : free.map((d) => { const k = `${s}|${d}`, c = st.conf[k]; return { id: d, d: dayOf(d), p: x.p, key: k, left: left(k, "pass"), ask: !c, place: c?.place }; });
    if (nights.length) out.push({ id: "P" + n, slug: s, name: x.n, cat: x.c, pic: x.i, price: x.p, was: 0, unit: x.q ? " for 2" : x.two ? " for a couple" : "", fix: x.q ?? (x.two ? 1 : 0), ask: !x.as, pass: true, speed: !!x.as, nights, date: "Pick your night", place: x.v ?? "Bengaluru", what: x.x, key: "1" + n++ });
  }
  for (const x of shop?.items ?? []) {
    const start = x.s + "T" + (x.t || "20:00"); if (now >= start) continue;
    const s = slug(x.n), k = `${s}|${x.s}`, c = st.conf[k];
    out.push({ id: "E" + n++, slug: s, name: x.n, cat: x.c, pic: x.i, price: x.p, was: x.w, ask: !c, date: dayOf(x.s) + (x.t ? ` · ${hour(start)}` : ""), d: dayOf(x.s), iso: x.s, place: c?.place || x.v, what: x.x + ".", key: start, start, stock: k, left: left(k, "event") });
  }
  // organisers' events from partner.nightlifez.com: already approved, price = their ticket + our booking fee, own ticket count
  for (const x of shop?.org ?? []) {
    const start = x.s + "T" + x.t, k = "org|" + x.eid; if (now >= start) continue;
    out.push({ id: "O" + n++, slug: x.slug, name: x.n, cat: x.c, pic: null, img: x.img, price: x.p, was: 0, ask: false, date: `${dayOf(x.s)} · ${hour(start)}`, d: dayOf(x.s), iso: x.s, place: `${x.v}, ${x.a}`, what: x.x, key: start, start, stock: k, left: Math.max(0, x.cap - (st.sold[k] ?? 0) - (st.held[k] ?? 0)), org: x.org, oid: x.oid, eid: x.eid, tp: x.tp });
  }
  return out.sort((a, b) => a.key.localeCompare(b.key));
}

// turns a choice into an order. All money is worked out here and nowhere else
export function quote(list, { slug: s, night, qty }) {
  const it = list.find((x) => x.slug === s); if (!it) return { error: "This event is over. Please pick another one." };
  const n = it.nights ? it.nights.find((x) => x.id === night) : null; if (it.nights && !n) return { error: "That night is closed. Please pick another night." };
  const passes = it.fix || Number(qty); if (!Number.isInteger(passes) || passes < 1 || passes > MAX) return { error: "Please choose 1 to 4 passes." };
  if ((n ?? it).left < passes) return { error: (n ?? it).left ? `Only ${n?.left ?? it.left} left for this one.` : "This one is sold out." };
  const unit = n?.p ?? it.price, total = it.fix ? it.price : unit * passes, v = n?.venue;
  return { slug: it.slug, name: it.name, cat: it.cat, night: it.speed ? n.id : null, iso: (n?.id ?? it.iso).slice(0, 10), start: it.start ?? null, qty: passes, unit, total, stock: n?.key ?? it.stock, ask: !!(n ? n.ask : it.ask), test: !!it.test, venue: v ?? null, door: !!n?.door,
    when: v ? `${n.d.split(",")[0]}, 6 PM to ${n.u}` : n ? n.d : it.date.replace(" · ", ", "), place: v ? `${v.name}, ${v.addr}` : n ? n.place ?? "" : it.place, unitLabel: it.unit ?? "", ...(it.oid ? { org: it.org, oid: it.oid, eid: it.eid, tickets: it.tp * passes, fee: total - it.tp * passes } : {}) };
}
// is this order still sellable? Same closing rules as the list above
export function stillOpen(o, now = ist()) { return o.door ? now < o.iso + "T22:00" : o.start ? now < o.start : now < o.iso + "T17:00"; }
