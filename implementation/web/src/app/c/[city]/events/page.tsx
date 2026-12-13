import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { EventsListing } from "@/components/events/EventsListing";
import { cityStaticParams, resolveCityPage } from "@/lib/cityPages";

// A city's events list, one cached HTML per city (ISR, 300s, tag-invalidated). Category, date,
// price, distance and sort are query params applied in the browser, so they never miss the cache.
export const revalidate = 300;
export const dynamicParams = true;

export function generateStaticParams() {
  return cityStaticParams();
}

export async function generateMetadata({ params }: { params: Promise<{ city: string }> }): Promise<Metadata> {
  const { city } = await params;
  const page = await resolveCityPage(city);
  if (!page) return {};
  return {
    title: `Live events in ${page.name} · nightlifez`,
    alternates: { canonical: `/c/${page.slug}/events` }
  };
}

export default async function CityEventsPage({ params }: { params: Promise<{ city: string }> }) {
  const { city } = await params;
  const page = await resolveCityPage(city);
  if (!page) notFound();
  return <EventsListing city={page.slug} />;
}
