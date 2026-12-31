/**
 * next/link prefetches every link that scrolls into view. For a cached (○/●) route that is a CDN
 * hit; for a per-request (ƒ) or personal route it is a function invocation for a page the
 * visitor may never open. Links to the routes below set prefetch={false}; everything else keeps
 * the default. tests/prefetch-control.test.ts enforces it for every <Link> in src/.
 */
export const NO_PREFETCH_ROUTE_PATTERNS: readonly RegExp[] = [
  // booking, checkout and payment (always live)
  /^\/events\/[^/?#]+\/book(?:[/?#]|$)/,
  /^\/checkout(?:[/?#]|$)/,
  /^\/bookings(?:[/?#]|$)/,
  /^\/r\//,
  // per-request pages
  /^\/search(?:[/?#]|$)/,
  /^\/lab(?:[/?#]|$)/,
  /^\/(?:movies|dining|play)\/[^/?#]+/,
  // personal / signed-in / social
  /^\/account(?:[/?#]|$)/,
  /^\/inbox(?:[/?#]|$)/,
  /^\/host(?:[/?#]|$)/,
  /^\/circle(?:[/?#]|$)/,
  /^\/u\/[^/?#]+/,
  /^\/i\/[^/?#]+/,
  /^\/events\/[^/?#]+\/room(?:[/?#]|$)/,
  /^\/trips(?:[/?#]|$)/,
  /^\/exclusive-access(?:[/?#]|$)/,
  /^\/memberships(?:[/?#]|$)/,
  // portals
  /^\/creator(?:[/?#]|$)/,
  /^\/organiser(?:[/?#]|$)/,
  /^\/organizer(?:[/?#]|$)/,
  /^\/admin(?:[/?#]|$)/,
  /^\/partner(?:[/?#]|$)/,
  /^\/promoter(?:[/?#]|$)/,
  /^\/staff(?:[/?#]|$)/,
  /^\/venue-portal(?:[/?#]|$)/
];

export function isNoPrefetchHref(href: string): boolean {
  if (!href.startsWith("/")) return false;
  return NO_PREFETCH_ROUTE_PATTERNS.some((re) => re.test(href));
}

/** For a computed href: false for dynamic/personal routes, otherwise undefined (Next's default). */
export function prefetchFor(href: string | null | undefined): false | undefined {
  return href && isNoPrefetchHref(href) ? false : undefined;
}
