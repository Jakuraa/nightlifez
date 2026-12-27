import type { Metadata } from "next";
import { cookies } from "next/headers";
import { getSessionCookieName } from "@/lib/auth";
import { Landing } from "@/components/organiser/Landing";
import { OrganiserApp } from "@/components/organiser/OrganiserApp";

export const dynamic = "force-dynamic";
const title = "Sell your event tickets free | NIGHTLIFEZ for organisers", description = "List your event in minutes. Buyers pay on WhatsApp by UPI. You keep your full ticket price and ask for it from the day after the sale.";
export const metadata: Metadata = { title, description, manifest: "/organiser.webmanifest", appleWebApp: { capable: true, title: "NIGHTLIFEZ", statusBarStyle: "default" }, openGraph: { title, description } };

/** Visitors from an ad see the offer at once, without waiting for a login check. */
export default async function SellPage() {
  return (await cookies()).get(getSessionCookieName()) ? <OrganiserApp /> : <Landing />;
}
