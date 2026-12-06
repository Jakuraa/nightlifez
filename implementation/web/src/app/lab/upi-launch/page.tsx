import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { isDeviceLabEnabled } from "@/lib/labGate";
import { UpiLaunchLab } from "./UpiLaunchLab";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "UPI app-launch lab", robots: { index: false, follow: false } };

/** Preview-only device lab: which way of opening a UPI app works on a real phone. 404 in production. */
export default function UpiLaunchLabPage() {
  if (!isDeviceLabEnabled(process.env)) notFound();
  return <UpiLaunchLab />;
}
