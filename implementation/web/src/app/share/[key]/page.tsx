import type { Metadata } from "next";
import { AdminApp } from "@/components/admin/AdminApp";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "NIGHTLIFEZ performance", robots: { index: false, follow: false }, referrer: "no-referrer" };
/** A private link for one investor or team member. The page holds no data; every API checks the key itself. */
export default async function SharePage({ params }: { params: Promise<{ key: string }> }) { return <AdminApp statsKey={(await params).key} />; }
