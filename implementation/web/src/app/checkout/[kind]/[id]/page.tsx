import { notFound } from "next/navigation";
import { AppHeader } from "@/components/AppHeader";
import { CheckoutFlow } from "@/components/checkout/CheckoutFlow";
import { parseCheckoutKind } from "@/lib/checkoutService";
import { getPublicCitiesAndEvents } from "@/lib/publicCatalog";

export const dynamic = "force-dynamic";

/** Steps 3–4 (pay, then wait for the organiser). Buyers come back here from /bookings. */
export default async function CheckoutPage({ params }: { params: Promise<{ kind: string; id: string }> }) {
  const { kind: rawKind, id } = await params;
  const kind = parseCheckoutKind(rawKind);
  if (!kind) notFound();
  const list = await getPublicCitiesAndEvents();
  return (
    <div className="min-h-screen bg-[#f7f6fc]">
      <AppHeader cities={list.cities} />
      <main className="mx-auto max-w-5xl px-3 pb-28 pt-5 sm:px-6 lg:pb-12">
        <CheckoutFlow kind={kind} id={id} />
      </main>
    </div>
  );
}
