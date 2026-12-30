"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import type { PulseEvent } from "@nightlifez/shared";
import { EventCard } from "@/components/EventCard";
import { getClientSession } from "@/lib/clientSession";
import { rankEventsByInterests } from "@/lib/eventFilters";

/**
 * Renders a compact "Picked for your interests" strip on the cached home page
 * strictly for signed-in visitors who saved optional discovery interests.
 * Anonymous visitors (no nlz_si hint) trigger zero network requests and render nothing.
 */
export function PersonalizedForYouStrip({ events }: { events: PulseEvent[] }) {
  const [favoriteCategories, setFavoriteCategories] = useState<string[]>([]);

  useEffect(() => {
    let cancelled = false;
    void getClientSession().then((session) => {
      if (cancelled || !session?.user) return;
      const raw = session.user.favoriteCategories;
      if (Array.isArray(raw)) {
        setFavoriteCategories(raw.filter((v): v is string => typeof v === "string" && v.trim().length > 0));
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const matched = useMemo(() => {
    if (favoriteCategories.length === 0 || events.length === 0) return [];
    const wanted = new Set(favoriteCategories.map((c) => c.trim().toLowerCase()));
    const onlyMatches = events.filter((e) => wanted.has(e.category.toLowerCase()));
    if (onlyMatches.length === 0) return [];
    return rankEventsByInterests(onlyMatches, favoriteCategories).slice(0, 3);
  }, [events, favoriteCategories]);

  if (matched.length === 0) return null;

  return (
    <section data-testid="personalized-interests-section">
      <div className="mb-3 flex items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-extrabold text-[#111319] sm:text-xl">Picked for your interests</h2>
          <p className="text-xs text-[#5e6473]">Based on your optional discovery preferences</p>
        </div>
        <Link
          prefetch={false}
          href="/account"
          className="text-xs font-bold text-[#5b3df5] hover:underline"
        >
          Edit interests →
        </Link>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {matched.map((evt) => (
          <EventCard key={`pref-${evt.id}`} event={evt} />
        ))}
      </div>
    </section>
  );
}
