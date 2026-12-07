"use client";

import { SEED_CITIES } from "@nightlifez/shared";
import { AppHeader } from "@/components/AppHeader";
import { MembershipWalletView } from "@/components/ui/MembershipWalletView";

export default function MembershipsWalletPage() {
  return (
    <div className="min-h-screen bg-[#f7f6fc] pb-16">
      <AppHeader cities={SEED_CITIES} />

      <main className="mx-auto max-w-4xl px-3 py-6 sm:px-6 sm:py-8">
        <MembershipWalletView />
      </main>
    </div>
  );
}
