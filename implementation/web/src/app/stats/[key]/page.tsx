import type { Metadata } from "next";
import { InsightsView } from "@/components/market/InsightsView";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "NIGHTLIFEZ numbers", robots: { index: false, follow: false }, referrer: "no-referrer" };
/** The owner's private link. The key is checked by the numbers API; a wrong key shows the login. */
export default async function StatsPage({ params }: { params: Promise<{ key: string }> }) {
  return <main className="mx-auto min-h-screen max-w-4xl space-y-4 bg-[#f6f7fb] px-4 pb-24 pt-6 text-[#111319]"><h1 className="text-xl font-extrabold tracking-tight">NIGHTLIFEZ numbers</h1><InsightsView statsKey={(await params).key} /></main>;
}
