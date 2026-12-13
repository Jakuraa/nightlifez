import Link from "next/link";
import { notFound } from "next/navigation";
import { SEED_CITIES } from "@nightlifez/shared";
import { AppHeader } from "@/components/AppHeader";
import { PassPicker } from "@/components/checkout/PassPicker";
import { listActiveMembershipPlans } from "@/lib/communityModulesService";
import { getPublicOrganiserPaymentInfo } from "@/lib/organiserPaymentService";

export const dynamic = "force-dynamic";

/** Step 2 for an Exclusive Access pass. */
export default async function JoinPassPage({ params }: { params: Promise<{ planId: string }> }) {
  const { planId } = await params;
  const plan = (await listActiveMembershipPlans()).find((p) => p.id === planId);
  if (!plan) notFound();
  const pay = await getPublicOrganiserPaymentInfo(plan.organizationId);
  return (
    <div className="min-h-screen bg-[#f6f7fb]">
      <AppHeader cities={SEED_CITIES} />
      <main className="mx-auto max-w-md space-y-3 px-3 pb-32 pt-5 lg:pb-10">
        <Link prefetch={false} href="/exclusive-access" className="inline-flex min-h-11 items-center text-sm font-bold text-[#5b3df5]">
          ← All passes
        </Link>
        <PassPicker plan={plan} payReady={Boolean(pay.upiEnabled && pay.upiId && pay.payeeDisplayName)} />
      </main>
    </div>
  );
}
