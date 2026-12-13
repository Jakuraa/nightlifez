import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { HomeFeed } from "@/components/home/HomeFeed";
import { cityStaticParams, resolveCityPage } from "@/lib/cityPages";

// A city's home, one cached HTML per city (ISR, 300s; dropped at once by revalidateTag /
// revalidatePath on any catalogue write). Reads no cookies, headers or query string.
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
    title: `Events, parties & nightlife in ${page.name} · nightlifez`,
    description: `Concerts, parties, comedy and nightlife in ${page.name}. Book tickets and free RSVPs on nightlifez.`,
    alternates: { canonical: `/c/${page.slug}` }
  };
}

export default async function CityHomePage({ params }: { params: Promise<{ city: string }> }) {
  const { city } = await params;
  const page = await resolveCityPage(city);
  if (!page) notFound();
  return <HomeFeed city={page.slug} />;
}
