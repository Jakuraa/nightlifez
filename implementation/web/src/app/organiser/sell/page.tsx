import type { Metadata } from "next";
import { cookies, headers } from "next/headers";
import { getSessionCookieName } from "@/lib/auth";
import { Landing } from "@/components/organiser/Landing";
import { lookScript } from "@/lib/look";
import { OrganiserApp } from "@/components/organiser/OrganiserApp";

export const dynamic = "force-dynamic";
const title = "Sell your event tickets free | NIGHTLIFEZ for organisers", description = "List your event in minutes. Buyers pay on WhatsApp by UPI. You keep your full ticket price and ask for it from the day after the sale.";
/** One app for guests and organisers on nightlifez.com. The older app of partner.nightlifez.com keeps its own file, so it goes on working. */
export async function generateMetadata(): Promise<Metadata> { const h = await headers(), old = (h.get("x-forwarded-host") || h.get("host") || "").startsWith("partner."); return { title, description, manifest: old ? "/organiser.webmanifest" : "/manifest.webmanifest", appleWebApp: { capable: true, title: "NIGHTLIFEZ", statusBarStyle: "default" }, openGraph: { title, description } }; }

/** Visitors from an ad see the offer at once, without waiting for a login check. */
export default async function SellPage() {
  return (await cookies()).get(getSessionCookieName()) ? <><script dangerouslySetInnerHTML={{ __html: lookScript("organiser", "system") }} /><OrganiserApp /></> : <Landing />;
}
