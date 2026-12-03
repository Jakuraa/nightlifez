import { NextResponse } from "next/server";
import { getPublicOrganiserPaymentInfo } from "@/lib/organiserPaymentService";
import { getPaymentReadinessStatus, isRazorpayConfigured } from "@/lib/paymentOrderService";
import { getEventDetail } from "@/lib/repository";
import { isDemoMode, isProductionRuntime } from "@/lib/runtimeEnv";

export async function GET(
  _request: Request,
  context: { params: Promise<{ slug: string }> }
) {
  const { slug } = await context.params;
  const detail = await getEventDetail(slug);
  if (!detail) {
    return NextResponse.json({ error: "Event not found." }, { status: 404 });
  }
  const orgId = detail.event.organizationId ?? "org-nightlifez-originals";
  const [directUpi, readiness] = await Promise.all([
    getPublicOrganiserPaymentInfo(orgId),
    getPaymentReadinessStatus(orgId)
  ]);
  return NextResponse.json({
    directUpi,
    razorpayEnabled: isRazorpayConfigured(),
    webhookConfigured: readiness.webhookSecretConfigured,
    verificationModel: readiness.verificationModel,
    checkoutAvailable: readiness.checkoutAvailable,
    warnings: readiness.warnings,
    demoMode: isDemoMode(),
    productionMode: isProductionRuntime()
  });
}
