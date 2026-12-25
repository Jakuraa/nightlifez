import type { City } from "@nightlifez/shared";
/**
 * A city for display in the browser. The full list of Indian places (750 KB) stays on the server: when the page's own
 * short list does not have the place, its name is made from the address ("new-delhi" becomes "New Delhi").
 */
export function cityBySlug(slug: string | null | undefined, list: readonly City[] = []): City | null {
  if (!slug || slug === "all") return null;
  return list.find((c) => c.slug === slug) ?? ({ slug, name: slug.split("-").map((w) => w.replace(/^./, (x) => x.toUpperCase())).join(" ") } as City);
}
