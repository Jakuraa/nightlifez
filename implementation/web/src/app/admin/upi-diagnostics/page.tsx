import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { isProductionRuntime } from "@/lib/runtimeEnv";
import { UpiDiagnosticsClient } from "./UpiDiagnosticsClient";

// Preview-only diagnostic. In Production this route does not exist (404); the
// API behind it applies the same gate plus owner/admin authorization.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "UPI intent diagnostics (Preview)",
  robots: { index: false, follow: false }
};

export default function UpiDiagnosticsPage() {
  if (isProductionRuntime()) notFound();
  return <UpiDiagnosticsClient />;
}
