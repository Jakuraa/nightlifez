/**
 * Fix 1 (perf/zero-cost-browsing): city pages are cached, the city choice lives in the path,
 * and the edge rewrite for a bare / or /events needs no database.
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { CITY_ALLOWLIST_SIZE, isAllowlistedCity } from "../src/generated/cityAllowlist.ts";
import { cityEventsHref, cityFromPath, cityHomeHref, isCitySlugShape } from "../src/lib/cityRoutes.ts";
import { decideCityRouting } from "../src/lib/cityRouting.ts";
import { applyEventListFilters, parseEventListFilters } from "../src/lib/eventFilters.ts";
import { listCitiesAndEvents } from "../src/lib/repository.ts";

const src = (rel: string) => fs.readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");
const code = (rel: string) => src(rel).replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");

const CACHED_PAGES = {
  "src/app/page.tsx": { revalidate: 900, dynamicParams: false },
  "src/app/events/page.tsx": { revalidate: 900, dynamicParams: false },
  "src/app/c/[city]/page.tsx": { revalidate: 900, dynamicParams: true },
  "src/app/c/[city]/events/page.tsx": { revalidate: 900, dynamicParams: true }
};

test("/, /events and the /c/[city] pages are ISR and read nothing per request", () => {
  for (const [file, want] of Object.entries(CACHED_PAGES)) {
    const c = code(file);
    assert.doesNotMatch(c, /force-dynamic|searchParams|\bcookies\(|\bheaders\(|serverSession|getSession/, `${file} must not read per-request data`);
    assert.match(c, new RegExp(`export const revalidate = ${want.revalidate};`), `${file} revalidate`);
    if (want.dynamicParams) {
      assert.match(c, /export const dynamicParams = true;/, `${file} renders unknown cities on demand`);
      assert.match(c, /generateStaticParams\(\)\s*\{\s*return cityStaticParams\(\);/, `${file} pre-builds cities with events`);
      assert.match(c, /alternates: \{ canonical: `\/c\/\$\{page\.slug\}/, `${file} has a canonical tag`);
    }
  }
  // The shared bodies must not read the request either.
  for (const f of ["src/components/home/HomeFeed.tsx", "src/components/events/EventsListing.tsx", "src/lib/cityPages.ts"]) {
    assert.doesNotMatch(code(f), /searchParams|\bcookies\(|\bheaders\(|getSession/, f);
  }
  assert.equal(fs.existsSync(new URL("../src/lib/serverSession.ts", import.meta.url)), false, "cookie-reading page helper is gone");
  // Pre-build list = cities with published public events.
  assert.match(code("src/lib/cityPages.ts"), /listCitiesAndEvents\(\{\}, \{ includeNonPublished: false \}\)/);
  // City pages take the long catalogue entry (dropped on every change), so they never wake the database.
  for (const f of ["src/components/home/HomeFeed.tsx", "src/components/events/EventsListing.tsx", "src/app/page.tsx"]) {
    assert.match(code(f), /ttl: "city"/, `${f} uses the 300s list cache`);
  }
  assert.match(code("src/lib/publicCatalog.ts"), /CITY_PAGE_TTL_S = MARKET \? 86_400 : 300/);
});

test("catalogue writes revalidate every cached public page at once", () => {
  const c = code("src/lib/publicCatalog.ts");
  for (const route of ["/", "/events", "/c/[city]", "/c/[city]/events", "/events/[slug]", "/venues/[slug]", "/artists/[slug]", "/o/[orgSlug]", "/sitemap.xml"]) {
    assert.ok(c.includes(`path: "${route}"`), `invalidatePublicCatalog revalidates ${route}`);
  }
  assert.match(c, /revalidateTag\(PUBLIC_CATALOG_TAG\)/);
  assert.match(c, /revalidatePath\(r\.path, r\.type\)/);
});

test("edge routing: ?city= links 308 to /c/<city>; cookie rewrites; no cookie serves the picker", () => {
  assert.deepEqual(decideCityRouting("/", "?city=bengaluru", null), { kind: "redirect", status: 308, pathname: "/c/bengaluru", search: "" });
  assert.deepEqual(decideCityRouting("/events", "?city=Goa&category=comedy&sort=price_asc", null), {
    kind: "redirect",
    status: 308,
    pathname: "/c/goa/events",
    search: "?category=comedy&sort=price_asc"
  });
  assert.deepEqual(decideCityRouting("/", "?city=all", "bengaluru"), { kind: "redirect", status: 307, pathname: "/", search: "", setCityCookieAll: true });
  assert.deepEqual(decideCityRouting("/events", "?city=not-a-real-place-xyz", null), { kind: "redirect", status: 308, pathname: "/events", search: "" });
  assert.deepEqual(decideCityRouting("/", "", "bengaluru"), { kind: "rewrite", pathname: "/c/bengaluru", search: "" });
  assert.deepEqual(decideCityRouting("/events", "?category=comedy", "indiranagar-bengaluru"), {
    kind: "rewrite",
    pathname: "/c/indiranagar-bengaluru/events",
    search: "?category=comedy"
  });
  assert.equal(decideCityRouting("/", "", null), null, "no cookie: static / with the picker");
  assert.equal(decideCityRouting("/", "", "all"), null, "'all': static /");
  for (const junk of ["../admin", "bengaluru;x", "<script>", "x".repeat(80), "%E0%A4%A", "zz-not-a-city"]) {
    assert.equal(decideCityRouting("/", "", junk), null, `cookie ${JSON.stringify(junk)} is not trusted`);
  }
  for (const p of ["/c/bengaluru", "/events/solstice", "/search", "/trips"]) {
    assert.equal(decideCityRouting(p, "?city=goa", "goa"), null, `${p} is not routed`);
  }
});

test("middleware applies decideCityRouting only on consumer hosts and does no I/O for it", () => {
  const mw = code("src/middleware.ts");
  assert.match(mw, /decideCityRouting\(request\.nextUrl\.pathname, request\.nextUrl\.search, request\.cookies\.get\(CITY_COOKIE\)\?\.value\)/);
  assert.match(mw, /if \(surface !== "admin" && surface !== "partner"\) \{\s*const cityRes = cityRouting\(request\);/);
  assert.match(mw, /NextResponse\.rewrite\(url\)/);
  const routing = code("src/lib/cityRouting.ts");
  assert.doesNotMatch(routing, /fetch\(|getPool|repository|next\/server/, "pure: no fetch, database or Next imports");
});

test("city allowlist is generated from the catalogue and up to date", () => {
  assert.ok(CITY_ALLOWLIST_SIZE > 5000);
  for (const s of ["bengaluru", "mumbai", "goa", "coimbatore", "indiranagar-bengaluru"]) assert.ok(isAllowlistedCity(s), s);
  for (const s of ["all", "zz-not-a-city", "BENGALURU", ""]) assert.equal(isAllowlistedCity(s), false, s);
  execFileSync(process.execPath, ["scripts/gen-city-allowlist.mts", "--check"], { cwd: new URL("..", import.meta.url), stdio: "pipe" });
  assert.match(src("package.json"), /"prebuild": "node scripts\/gen-city-allowlist\.mts"/);
});

test("city link helpers", () => {
  assert.equal(cityHomeHref("goa"), "/c/goa");
  assert.equal(cityHomeHref("all"), "/");
  assert.equal(cityHomeHref(null), "/");
  assert.equal(cityEventsHref("goa"), "/c/goa/events");
  assert.equal(cityEventsHref("all", new URLSearchParams({ category: "comedy" })), "/events?category=comedy");
  assert.equal(cityFromPath("/c/goa/events"), "goa");
  assert.equal(cityFromPath("/events"), null);
  assert.ok(isCitySlugShape("indiranagar-bengaluru"));
  assert.equal(isCitySlugShape("a"), false);
  assert.equal(isCitySlugShape("../x"), false);
});

test("client-side event filters give the same list as the server query", async () => {
  const { events: all } = await listCitiesAndEvents({}, { includeNonPublished: false });
  assert.ok(all.length > 0);
  const queries = [
    "",
    "category=comedy",
    "category=concerts&sort=price_asc",
    "dateWindow=weekend",
    "dateWindow=today",
    "maxPrice=2000&sort=price_desc",
    "maxDist=5&sort=date_asc"
  ];
  for (const qs of queries) {
    const filters = parseEventListFilters(new URLSearchParams(qs));
    const { events: server } = await listCitiesAndEvents(filters, { includeNonPublished: false });
    assert.deepEqual(
      applyEventListFilters(all, filters).map((e) => e.id),
      server.map((e) => e.id),
      `filters "${qs}" match`
    );
  }
});

test("old ?city= links are gone from the discovery UI; sitemap lists city pages; robots-safe canonical base", () => {
  for (const f of ["src/components/home/HomeFeed.tsx", "src/components/events/EventsBrowser.tsx"]) {
    assert.doesNotMatch(code(f), /\/events\?city=|`\/\?city=\$/, f);
  }
  for (const f of ["src/components/AppHeader.tsx", "src/components/MobileBottomNav.tsx"]) {
    const c = code(f);
    assert.match(c, /cityHomeHref\(/, `${f} links For You to /c/<city>`);
    assert.match(c, /cityEventsHref\(/, `${f} links Events to /c/<city>/events`);
  }
  const sitemap = code("src/app/sitemap.ts");
  assert.match(sitemap, /\/c\/\$\{city\}`/);
  assert.match(sitemap, /\/c\/\$\{city\}\/events`/);
  assert.match(code("src/app/layout.tsx"), /metadataBase: new URL\(/);
});

test("typed searches are debounced 300ms with a 2-character minimum", () => {
  for (const f of ["src/components/LocationDirectoryModal.tsx", "src/components/PreferredCitySelector.tsx"]) {
    const c = code(f);
    assert.match(c, /if \(q\.length === 1\) return;/, `${f} min length 2`);
    assert.match(c, /q \? 300 : 0/, `${f} 300ms debounce`);
  }
  assert.match(code("src/components/AppHeader.tsx"), /SEARCH_MIN_CHARS = 2/);
  assert.match(code("src/app/search/page.tsx"), /minLength=\{2\}/);
});
