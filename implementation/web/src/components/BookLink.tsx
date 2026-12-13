"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { buildBookHref } from "@/lib/bookLink";

/**
 * "Book tickets" link on the cached event page. The server renders the plain /book href (one
 * HTML for every visitor); after hydration it appends ref / campaignId / placementId / utm_*
 * from the visitor's own URL. /book is dynamic, so it is never prefetched.
 */
export function BookLink({
  eventSlug,
  className,
  children
}: {
  eventSlug: string;
  className?: string;
  children: ReactNode;
}) {
  const [href, setHref] = useState(() => buildBookHref(eventSlug));
  useEffect(() => {
    setHref(buildBookHref(eventSlug, window.location.search));
  }, [eventSlug]);
  return (
    <Link href={href} prefetch={false} className={className} data-testid="book-link">
      {children}
    </Link>
  );
}
