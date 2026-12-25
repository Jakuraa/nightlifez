import type { Metadata } from "next";
import { AdminApp } from "@/components/admin/AdminApp";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "NIGHTLIFEZ numbers", robots: { index: false, follow: false }, referrer: "no-referrer" };
/** The owner's private link: numbers only. The key is checked by the API; a wrong key shows the login. */
export default async function StatsPage({ params }: { params: Promise<{ key: string }> }) { return <AdminApp statsKey={(await params).key} />; }
