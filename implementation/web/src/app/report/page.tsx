import type { Metadata } from "next";
import { AppHeader } from "@/components/AppHeader";
import { MyReports } from "@/components/report/ReportForm";

export const metadata: Metadata = { title: "Tell NIGHTLIFEZ: report a problem", description: "Report a problem, a bad listing, or send us an idea.", robots: { index: false, follow: false } };
export default function ReportPage() {
  return <div className="min-h-screen pb-10"><AppHeader cities={[]} selectedCity="all" /><main className="mx-auto max-w-5xl space-y-4 px-3 py-5 sm:px-6"><h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">Something wrong? Tell us.</h1><p className="text-[#5e6473]">Every report reaches the NIGHTLIFEZ team at once. No login needed.</p><MyReports /></main></div>;
}
