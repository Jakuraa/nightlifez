/**
 * Fix 5 (perf/zero-cost-browsing): <Link> prefetch only for cached routes. A link to a dynamic
 * or personal route (book, checkout, bookings, search, portals, ...) sets prefetch={false}, so
 * scrolling past it does not invoke a function.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { hrefLiteral, scanLinks } from "./helpers/linkScan.ts";
import { isNoPrefetchHref, prefetchFor } from "../src/lib/prefetchPolicy.ts";

const SRC = fileURLToPath(new URL("../src", import.meta.url));
const links = scanLinks(SRC);
const variants = (lit: string) => [lit.replace(/\$\{[^}]*\}?/g, "_"), lit.replace(/\$\{[^}]*\}?/g, "")];

/** Computed hrefs that only ever point at cached public pages (default prefetch is right). */
const CACHED_COMPUTED = new Set([
  "components/BrandMark.tsx href", // "/" (static, or the rewritten /c/<city>)
  "components/home/HomeFeed.tsx categoryHref(cat.key, city)", // /c/<city>/events?category=
  "components/ui/DigitalTicket.tsx d.eventHref" // /events/<slug>
]);

test("policy: dynamic/personal routes are no-prefetch, cached catalogue routes are not", () => {
  for (const h of [
    "/events/solstice/book",
    "/events/solstice/book?ref=X",
    "/checkout/ticket/b1",
    "/bookings",
    "/bookings?tab=passes",
    "/search?q=jazz",
    "/account",
    "/organiser",
    "/admin/users",
    "/creator",
    "/partner",
    "/promoter/apply",
    "/lab/upi-launch",
    "/r/PRIYA10",
    "/movies/dune",
    "/trips?city=goa"
  ]) {
    assert.ok(isNoPrefetchHref(h), h);
    assert.equal(prefetchFor(h), false, h);
  }
  for (const h of ["/", "/events", "/c/goa", "/c/goa/events?category=comedy", "/events/solstice", "/venues/x", "/artists/y", "/o/z", "/movies", "/bookingsx"]) {
    assert.equal(isNoPrefetchHref(h), false, h);
    assert.equal(prefetchFor(h), undefined, h);
  }
});

test("every <Link> to a no-prefetch route sets prefetch={false}", () => {
  assert.ok(links.length > 80, "scanner found the links");
  const bad = links.filter((l) => {
    const lit = hrefLiteral(l.href);
    return lit !== null && variants(lit).some(isNoPrefetchHref) && l.prefetch !== "false";
  });
  assert.deepEqual(bad.map((l) => `${l.file}:${l.line} ${l.href}`), []);
});

test("every computed-href <Link> either uses prefetchFor() / false or is a known cached link", () => {
  const unknown = links.filter((l) => {
    if (hrefLiteral(l.href) !== null) return false;
    if (l.prefetch === "false" || /^prefetchFor\(/.test(l.prefetch ?? "")) return false;
    return !CACHED_COMPUTED.has(`${l.file} ${l.href}`);
  });
  assert.deepEqual(unknown.map((l) => `${l.file}:${l.line} href={${l.href}} prefetch=${l.prefetch}`), []);
});

test("header, bottom nav and event cards: cached tabs prefetch, the rest do not", () => {
  const header = links.filter((l) => l.file === "components/AppHeader.tsx");
  assert.ok(header.some((l) => l.href === "href" && l.prefetch === "prefetchFor(href)"), "tabs decide per href");
  for (const l of header) {
    const lit = hrefLiteral(l.href);
    if (lit && /^\/(bookings|account)/.test(lit)) assert.equal(l.prefetch, "false", `${l.file}:${l.line}`);
  }
  assert.ok(links.some((l) => l.file === "components/MobileBottomNav.tsx" && l.prefetch === "prefetchFor(href)"));
  assert.ok(links.some((l) => l.file === "components/BookLink.tsx" && l.prefetch === "false"));
  // Event-card grids link to cached /events/<slug>: default prefetch stays.
  const cards = links.filter((l) => /EventCard|EventGrid|EventsBrowser/.test(l.file));
  for (const l of cards) assert.notEqual(l.prefetch, "false", `${l.file}:${l.line} is a cached event page`);
});
