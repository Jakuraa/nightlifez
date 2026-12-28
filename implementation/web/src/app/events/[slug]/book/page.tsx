import Link from "next/link";
import { notFound } from "next/navigation";
import { AppHeader } from "@/components/AppHeader";
import { ReferralTracker } from "@/components/ReferralTracker";
import { TicketPicker } from "@/components/checkout/TicketPicker";
import { WhatsAppBooking } from "@/components/market/WhatsAppBooking";
import { requireShopBridge } from "@/lib/marketplace/bridge";
import { isMarketplaceMode } from "@/lib/marketplace/config";
import { getPublicOrganiserPaymentInfo } from "@/lib/organiserPaymentService";
import { getEventDetail } from "@/lib/repository";
import { getPublicCitiesAndEvents } from "@/lib/publicCatalog";

export const dynamic = "force-dynamic";

export default async function BookEventPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const [detail, list] = await Promise.all([getEventDetail(slug), getPublicCitiesAndEvents()]);
  if (!detail) notFound();
  // Marketplace mode: the shop knows the live price, nights and stock. The payment is on WhatsApp.
  const item = isMarketplaceMode() ? (await requireShopBridge().list()).find((x) => x.slug === slug) : null;
  if (isMarketplaceMode() && !item) notFound();
  const pay = await getPublicOrganiserPaymentInfo(detail.event.organizationId ?? "org-nightlifez-originals");

  return (
    <div className="min-h-screen bg-[#f6f7fb]">
      <AppHeader cities={list.cities} selectedCity={detail.event.citySlug} />
      <main className="mx-auto max-w-md space-y-3 px-3 pb-32 pt-5 lg:pb-10">
        <Link href={`/events/${detail.event.slug}`} className="inline-flex min-h-11 items-center text-sm font-bold text-[#1f4fe0]">
          ← Back to event
        </Link>
        <ReferralTracker eventId={detail.event.id} touchType="CHECKOUT_START" />
        {item ? <WhatsAppBooking item={item} /> : <TicketPicker event={detail.event} payReady={Boolean(pay.upiEnabled && pay.upiId && pay.payeeDisplayName)} />}
      </main>
    </div>
  );
}
