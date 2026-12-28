import type { Metadata } from "next";
import { AppHeader } from "@/components/AppHeader";
import { Crew } from "@/components/crew/Crew";
import { crewPicks } from "@/lib/crew/crew";
import { MARKET } from "@/lib/market";
import { getPublicCitiesAndEvents } from "@/lib/publicCatalog";
import { notFound } from "next/navigation";

// The same page for everybody, kept for 15 minutes. What is personal comes later, straight to the phone.
export const revalidate = 900;
export const metadata: Metadata = { title: "Crew: go out with 3 new people | nightlifez", description: "Coming alone? Find your night type in 8 taps, take a seat in a crew of four, and go to a real event together. For people from 21 up.", alternates: { canonical: "/crew" }, openGraph: { title: "Go out with 3 people you don't know yet", description: "Find your night type in 8 taps and take a seat in a crew of four." } };
export default async function CrewPage() {
  if (!MARKET) notFound();
  const [{ cities }, events] = await Promise.all([getPublicCitiesAndEvents(), crewPicks().catch(() => [])]);
  return <div className="min-h-screen pb-24"><AppHeader cities={cities} /><main className="mx-auto max-w-2xl px-3 py-4 sm:px-6"><Crew first={events} /></main></div>;
}
