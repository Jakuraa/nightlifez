"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { SEED_CITIES } from "@nightlifez/shared";
import { AppHeader } from "@/components/AppHeader";

interface InviteView {
  invite: {
    token: string;
    eventSlug: string;
    inviterName: string;
    guestNote: string | null;
    status: "OPEN" | "CLAIMED" | "REVOKED";
    expiresAt: string;
  };
  event: {
    title: string;
    dateLabel: string;
    citySlug: string;
    category: string;
    organizerName: string;
    artworkUrl: string | null;
    venuePreview: string;
  } | null;
}

export default function PlusOneClaimPage() {
  const { token } = useParams<{ token: string }>();
  const router = useRouter();
  const [view, setView] = useState<InviteView | null>(null);
  const [loading, setLoading] = useState(true);
  const [claiming, setClaiming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [passCode, setPassCode] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/invites/plus-one/${encodeURIComponent(token)}/claim`, { cache: "no-store" });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) setError(json?.error ?? "Invite link not found.");
      else setView(json as InviteView);
    } catch {
      setError("Network error loading invite.");
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  async function claim() {
    setClaiming(true);
    setError(null);
    try {
      const res = await fetch(`/api/invites/plus-one/${encodeURIComponent(token)}/claim`, {
        method: "POST"
      });
      const json = await res.json().catch(() => ({}));
      if (res.status === 401) {
        router.push("/account");
        return;
      }
      if (!res.ok) {
        setError(json?.error ?? "Could not claim pass.");
        return;
      }
      setPassCode(json?.rsvp?.passCode ?? "CONFIRMED");
      await load();
    } finally {
      setClaiming(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#101018] pb-20 text-white">
      <AppHeader cities={SEED_CITIES} />
      <main className="mx-auto max-w-md px-4 py-8">
        {loading ? (
          <div className="rounded-3xl bg-white/10 p-8 text-center text-sm text-white/75">Loading +1 invite...</div>
        ) : !view ? (
          <div className="space-y-3 rounded-3xl bg-white/10 p-6 text-center">
            <h1 className="text-xl font-extrabold">Invite Unavailable</h1>
            <p className="text-sm text-white/75">{error}</p>
            <Link href="/events" className="inline-block rounded-full bg-[#5b3df5] px-5 py-2.5 text-sm font-bold text-white">
              Browse Events
            </Link>
          </div>
        ) : (
          <div className="overflow-hidden rounded-3xl border border-white/15 bg-white text-[#111319] shadow-2xl">
            {view.event?.artworkUrl ? (
              <img src={view.event.artworkUrl} alt={view.event.title} className="h-44 w-full object-cover" />
            ) : null}
            <div className="space-y-4 p-6">
              <div className="inline-flex items-center gap-1.5 rounded-full bg-[#efeafe] px-3 py-1 text-[11px] font-bold text-[#5b3df5]">
                +1 Invite from {view.invite.inviterName}
              </div>
              <h1 className="text-2xl font-extrabold leading-tight">
                {view.event?.title ?? view.invite.eventSlug}
              </h1>
              {view.event ? (
                <div className="space-y-1 text-xs text-[#5e6473]">
                  <p className="font-bold text-[#111319]">{view.event.dateLabel}</p>
                  <p>{view.event.venuePreview}</p>
                  <p>Hosted by {view.event.organizerName}</p>
                </div>
              ) : null}
              {view.invite.guestNote ? (
                <p className="rounded-xl bg-[#f6f7fb] p-3 text-xs italic text-[#111319]">
                  “{view.invite.guestNote}”
                </p>
              ) : null}

              {error ? (
                <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">
                  {error}
                </p>
              ) : null}

              {passCode ? (
                <div className="space-y-3 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-center" data-testid="plus1-claimed-box">
                  <p className="text-sm font-extrabold text-emerald-900">Your +1 pass is confirmed!</p>
                  <p className="font-mono text-xs font-bold text-emerald-800">{passCode}</p>
                  <div className="flex flex-col gap-2">
                    <Link prefetch={false} href="/bookings" className="rounded-xl bg-[#111319] py-2.5 text-xs font-bold text-white">
                      Open My QR Pass
                    </Link>
                    <Link prefetch={false} href={`/events/${view.invite.eventSlug}/room`} className="rounded-xl bg-[#5b3df5] py-2.5 text-xs font-bold text-white">
                      Join Event Room Chat
                    </Link>
                  </div>
                </div>
              ) : view.invite.status === "OPEN" ? (
                <button
                  type="button"
                  disabled={claiming}
                  data-testid="claim-plus1-btn"
                  onClick={() => void claim()}
                  className="min-h-12 w-full rounded-2xl bg-[#5b3df5] text-sm font-bold text-white transition hover:bg-[#4328d6] disabled:opacity-50"
                >
                  {claiming ? "Claiming pass..." : "Claim +1 Pass"}
                </button>
              ) : (
                <div className="rounded-xl bg-[#f6f7fb] p-3 text-center text-xs font-bold text-[#5e6473]">
                  This invite is {view.invite.status.toLowerCase()}.
                </div>
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
