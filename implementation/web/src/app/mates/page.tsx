import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AppHeader } from "@/components/AppHeader";
import { Mates } from "@/components/mates/Mates";
import { MARKET } from "@/lib/market";
import { picks } from "@/lib/mates/mates";
import { getPublicCitiesAndEvents } from "@/lib/publicCatalog";

// The same page for everybody, kept for 15 minutes. What is personal comes later, straight to the phone.
export const revalidate = 900;
export const metadata: Metadata = { title: "Find a companion for your night out | nightlifez Mates", description: "Going solo? Find a companion, chat first, and go to the event together. One of you pays, or each pays their own. Your number stays private. For people from 21 up.", alternates: { canonical: "/mates" }, openGraph: { title: "Don't go alone. Find your companion.", description: "Chat first, then go out together." } };
export default async function MatesPage() {
  if (!MARKET) notFound(); const [{ cities }, events] = await Promise.all([getPublicCitiesAndEvents(), picks().catch(() => [])]);
  return <div className="min-h-screen pb-24"><AppHeader cities={cities} /><main className="mx-auto max-w-2xl px-3 py-3 sm:px-6"><Mates first={events} /></main></div>;
}
