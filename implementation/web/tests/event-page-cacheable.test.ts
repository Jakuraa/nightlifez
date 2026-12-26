/**
 * The event detail page is one cached HTML for every visitor (ISR, 60s), so it must not read
 * anything per request; the visitor's attribution params reach /book through <BookLink>.
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { BOOK_PASS_THROUGH_PARAMS, buildBookHref } from "../src/lib/bookLink.ts";

const src = (rel: string) => fs.readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");
const code = (rel: string) => src(rel).replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");

test("event page is ISR: revalidate 900, dynamicParams, empty generateStaticParams, no per-request reads", () => {
  const page = code("src/app/events/[slug]/page.tsx");
  assert.doesNotMatch(page, /force-dynamic/);
  assert.doesNotMatch(page, /searchParams/, "no searchParams: they opt the route into dynamic rendering");
  assert.doesNotMatch(page, /\bcookies\(|\bheaders\(|getSession|serverSession/, "no cookies / headers / session");
  assert.match(page, /export const revalidate = 900;/);
  assert.match(page, /export const dynamicParams = true;/);
  assert.match(page, /export function generateStaticParams\(\)[^\n]*\{\n\s*return \[\];\n\}/);
  assert.match(page, /getPublicEventDetail\(slug\)/, "reads the shared, tag-invalidated catalogue cache");
  assert.doesNotMatch(page, /\/book\?/, "no server-built book href with params");
  assert.equal((page.match(/<BookLink\b/g) ?? []).length, 2, "both Book buttons are BookLink");
});

test("BookLink is a client component that reads window.location.search and never prefetches /book", () => {
  const c = code("src/components/BookLink.tsx");
  assert.match(src("src/components/BookLink.tsx"), /^"use client";/);
  assert.match(c, /window\.location\.search/);
  assert.match(c, /prefetch=\{false\}/);
});

test("buildBookHref carries ref, campaignId, placementId and utm_* only", () => {
  assert.deepEqual([...BOOK_PASS_THROUGH_PARAMS], ["ref", "campaignId", "placementId", "utm_source", "utm_medium", "utm_campaign"]);
  assert.equal(buildBookHref("solstice"), "/events/solstice/book");
  assert.equal(buildBookHref("solstice", "?x=1&city=goa"), "/events/solstice/book", "other params are dropped");
  assert.equal(
    buildBookHref("solstice", "?utm_campaign=c%201&ref=ABC&fbclid=z&campaignId=cmp_1&placementId=p&utm_source=ig&utm_medium=story"),
    "/events/solstice/book?ref=ABC&campaignId=cmp_1&placementId=p&utm_source=ig&utm_medium=story&utm_campaign=c+1"
  );
  assert.equal(buildBookHref("solstice", "?ref=%20%20"), "/events/solstice/book", "blank values are dropped");
  assert.equal(buildBookHref("a/b"), "/events/a%2Fb/book", "slug is encoded");
});

test("the book page stays dynamic and reads live stock", () => {
  const book = code("src/app/events/[slug]/book/page.tsx");
  assert.match(book, /force-dynamic|cookies\(|searchParams/);
  assert.match(book, /getEventDetail\(slug\)/);
  assert.doesNotMatch(book, /getPublicEventDetail|revalidate\s*=/);
});
