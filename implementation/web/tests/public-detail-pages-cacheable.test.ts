/**
 * Fix 2 (perf/zero-cost-browsing): venue, artist and organiser storefront pages get the event
 * page's ISR treatment and read nothing per request.
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const code = (rel: string) =>
  fs.readFileSync(new URL(`../${rel}`, import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");

const PAGES: Record<string, string> = {
  "src/app/venues/[slug]/page.tsx": "slug",
  "src/app/artists/[slug]/page.tsx": "slug",
  "src/app/o/[orgSlug]/page.tsx": "orgSlug",
  "src/app/events/[slug]/page.tsx": "slug"
};

for (const [file, param] of Object.entries(PAGES)) {
  test(`${file} is ISR (on-demand params) with no per-request reads`, () => {
    const c = code(file);
    assert.doesNotMatch(c, /force-dynamic|force-no-store|revalidate = 0\b/);
    assert.doesNotMatch(c, /searchParams|\bcookies\(|\bheaders\(|getSession|serverSession|draftMode\(/);
    assert.match(c, file.includes("/events/") ? /export const revalidate = 900;/ : /export const revalidate = 3600;/);
    assert.match(c, /export const dynamicParams = true;/);
    assert.match(c, new RegExp(`export function generateStaticParams\\(\\): \\{ ${param}: string \\}\\[\\] \\{\\n\\s*return \\[\\];`));
  });
}

test("storefront and detail reads stay on the public (published-only) catalogue", () => {
  const storefront = code("src/lib/sellerGuestService.ts");
  assert.match(storefront, /listCitiesAndEvents\(\{\}, \{ includeNonPublished: false \}\)/);
  assert.match(storefront, /approvalStatus !== "APPROVED"/, "unapproved organisers stay hidden");
});
