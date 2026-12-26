/**
 * The running Instagram ads. One link serves all of them: /go?a={{ad.name}}&c={{adset.name}}. Meta sometimes opens the
 * site with the ad's own number instead, so the numbers are listed too. A new ad must be added here.
 */
const ADID: Record<string, string> = {
  "52653474654441": "blr-speed", "52653474654641": "blr-affair", "52653474650841": "blr-mingle", "52653474650241": "blr-secret", "52653474651841": "blr-flirt",
  "52653479056641": "chn-speed", "52653479056241": "chn-affair", "52653479055841": "chn-mingle", "52653479056041": "chn-secret", "52653479056441": "chn-flirt",
  "52653479055641": "hyd-speed", "52653479055441": "hyd-affair", "52653479054841": "hyd-mingle", "52653479055041": "hyd-secret", "52653479055241": "hyd-flirt",
  "52653479054241": "cbe-speed", "52653479054041": "cbe-affair", "52653479053841": "cbe-mingle", "52653479054441": "cbe-secret", "52653479054641": "cbe-flirt",
  "52653583247841": "cok-speed", "52653583247041": "cok-affair", "52653583247441": "cok-mingle", "52653583247641": "cok-secret", "52653583247241": "cok-flirt"
};
const SLUG: Record<string, string> = { speed: "speed-meets", affair: "speed-strangers-affair", mingle: "meet-and-mingle", secret: "secret-relation", flirt: "flirt-and-connect" };
const TAIL: Record<string, string> = { blr: "", chn: "-chennai", hyd: "-hyderabad", cbe: "-coimbatore", cok: "-kochi" };
const NAME: Record<string, string> = { speed: "Speed Meet", affair: "Strangers Affair", mingle: "Meet & Mingle", secret: "Secret Relation", flirt: "Flirt & Connect" };
const TOWN: Record<string, string> = { blr: "Bengaluru", chn: "Chennai", hyd: "Hyderabad", cbe: "Coimbatore", cok: "Kochi" };

export const cleanSource = (x: string | null | undefined): string => { const s = String(x ?? "").toLowerCase(); return /^[a-z0-9_-]{2,40}$/.test(s) ? ADID[s] ?? s : ""; };
export function sourceName(raw: string): string {
  const s = ADID[raw] ?? raw, [c = "", n = ""] = s.split("-");
  if (TOWN[c] && NAME[n]) return `${TOWN[c]} · ${NAME[n]}`;
  return s === "wa-chat" ? "From our WhatsApp chat" : s === "instagram" ? "Instagram, other" : s === "link_in_bio" ? "Instagram profile link" : s || "Opened it directly";
}
const pathOf = (code: string) => { const [c = "blr", n = "speed"] = code.split("-"); return `/events/${SLUG[n] ?? SLUG.speed}${TAIL[c] ?? ""}`; };

/** Where an ad visitor belongs, or null when the address is fine. No database, so it can run in the middleware. */
export function adRedirect(pathname: string, params: URLSearchParams): { pathname: string; source: string } | null {
  if (pathname === "/go") {
    const a = params.get("a") ?? "", c = params.get("c") ?? "";
    const n = /affair|stranger/i.test(a) ? "affair" : /mingle/i.test(a) ? "mingle" : /secret/i.test(a) ? "secret" : /flirt/i.test(a) ? "flirt" : "speed";
    const t = /chennai/i.test(c) ? "chn" : /hyderabad/i.test(c) ? "hyd" : /coimbatore/i.test(c) ? "cbe" : /kochi/i.test(c) ? "cok" : "blr", code = `${t}-${n}`;
    return { pathname: pathOf(code), source: /bengaluru|chennai|hyderabad|coimbatore|kochi/i.test(c) ? code : "instagram" };
  }
  const own = ADID[params.get("utm_content") ?? ""];
  if (!own || !/^\/(events(\/[a-z0-9-]+(\/book)?)?|c\/[a-z-]+(\/events)?)?$/.test(pathname)) return null;
  const to = pathOf(own);
  return pathname === to || pathname === `${to}/book` ? null : { pathname: to, source: own };
}
