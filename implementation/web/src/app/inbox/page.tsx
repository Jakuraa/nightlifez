"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { SEED_CITIES, type PlatformNotification } from "@nightlifez/shared";
import { AppHeader } from "@/components/AppHeader";
import { getClientSession } from "@/lib/clientSession";

interface RoomLink {
  slug: string;
  title: string;
  subtitle: string;
  badge: string;
}

interface PlusOneItem {
  id: string;
  token: string;
  eventSlug: string;
  guestNote: string | null;
  status: "OPEN" | "CLAIMED" | "REVOKED";
  expiresAt: string;
}

export default function InboxPage() {
  const [tab, setTab] = useState<"rooms" | "invites" | "updates">("rooms");
  const [rooms, setRooms] = useState<RoomLink[]>([]);
  const [invites, setInvites] = useState<PlusOneItem[]>([]);
  const [notifications, setNotifications] = useState<PlatformNotification[]>([]);
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [selectedEventSlug, setSelectedEventSlug] = useState("");
  const [guestNote, setGuestNote] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const meJson = await getClientSession();
      if (!meJson?.user) {
        setSignedIn(false);
        return;
      }
      setSignedIn(true);

      const [bkRes, rsvpRes, invRes, notifRes] = await Promise.all([
        fetch("/api/bookings", { cache: "no-store" }),
        fetch("/api/rsvps", { cache: "no-store" }),
        fetch("/api/invites/plus-one", { cache: "no-store" }),
        fetch("/api/notifications", { cache: "no-store" })
      ]);

      const roomMap = new Map<string, RoomLink>();
      if (bkRes.ok) {
        const bj = await bkRes.json();
        for (const b of bj.bookings ?? []) {
          if (b.eventSlug) {
            roomMap.set(b.eventSlug, {
              slug: b.eventSlug,
              title: b.eventTitle ?? b.eventSlug,
              subtitle: `Booking · ${b.status}`,
              badge: "Guest"
            });
          }
        }
      }
      if (rsvpRes.ok) {
        const rj = await rsvpRes.json();
        for (const r of rj.rsvps ?? []) {
          if (r.eventSlug && r.status !== "CANCELLED") {
            roomMap.set(r.eventSlug, {
              slug: r.eventSlug,
              title: r.eventTitle ?? r.eventSlug,
              subtitle: `RSVP · ${r.status}`,
              badge: "Guest"
            });
          }
        }
      }
      const roomList = Array.from(roomMap.values());
      setRooms(roomList);
      if (!selectedEventSlug && roomList[0]) setSelectedEventSlug(roomList[0].slug);

      if (invRes.ok) {
        const ij = await invRes.json();
        setInvites(ij.invites ?? []);
      }
      if (notifRes.ok) {
        const nj = await notifRes.json();
        setNotifications(nj.notifications ?? []);
      }
    } catch {
      setError("Could not load Inbox right now.");
    }
  }, [selectedEventSlug]);

  useEffect(() => {
    void load();
  }, [load]);

  async function createPlusOne(e: React.FormEvent) {
    e.preventDefault();
    setNotice(null);
    setError(null);
    if (!selectedEventSlug) {
      setError("Confirm an RSVP or booking first to create a +1 invite.");
      return;
    }
    const res = await fetch("/api/invites/plus-one", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ eventSlug: selectedEventSlug, guestNote })
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(json?.error ?? "Could not create +1 invite.");
      return;
    }
    setGuestNote("");
    setNotice(`Created single-use +1 invite link: /i/${json.invite.token}`);
    await load();
  }

  async function revokeInvite(token: string) {
    const res = await fetch(`/api/invites/plus-one?token=${encodeURIComponent(token)}`, { method: "DELETE" });
    if (res.ok) {
      setNotice("Invite link revoked.");
      await load();
    }
  }

  return (
    <div className="min-h-screen bg-[#f6f7fb] pb-24">
      <AppHeader cities={SEED_CITIES} />
      <main className="mx-auto max-w-4xl space-y-5 px-3 py-6 sm:px-6">
        <div>
          <h1 className="text-2xl font-extrabold text-[#111319] sm:text-3xl">Inbox</h1>
          <p className="mt-1 text-sm text-[#5e6473]">
            Event group chats, live polls, +1 invite links, and booking updates.
          </p>
        </div>

        {signedIn === false ? (
          <div className="space-y-3 rounded-2xl border border-[#e4e6f0] bg-white p-8 text-center">
            <h2 className="text-lg font-extrabold text-[#111319]">Sign in to open your Inbox</h2>
            <p className="text-sm text-[#5e6473]">
              Event rooms, +1 invites, and notifications unlock once verified.
            </p>
            <Link prefetch={false} href="/account" className="inline-block rounded-full bg-[#5b3df5] px-6 py-2.5 text-sm font-bold text-white">
              Sign in or Pick Preview Persona
            </Link>
          </div>
        ) : (
          <>
            <div className="flex gap-2 overflow-x-auto pb-1">
              {([
                ["rooms", `Event Rooms (${rooms.length})`],
                ["invites", `+1 Invites (${invites.length})`],
                ["updates", `Updates (${notifications.length})`]
              ] as const).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setTab(k)}
                  className={`min-h-10 shrink-0 rounded-full border px-4 text-xs font-bold transition ${
                    tab === k ? "border-[#5b3df5] bg-[#5b3df5] text-white" : "border-[#d5d8e6] bg-white text-[#111319]"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {notice ? (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-900">
                {notice}
              </div>
            ) : null}
            {error ? (
              <div role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">
                {error}
              </div>
            ) : null}

            {tab === "rooms" ? (
              rooms.length === 0 ? (
                <div className="space-y-3 rounded-2xl border border-[#e4e6f0] bg-white p-8 text-center text-sm text-[#5e6473]">
                  <p>No confirmed event rooms yet. RSVP or book an event to unlock its group chat.</p>
                  <Link href="/events" className="inline-block rounded-full bg-[#111319] px-5 py-2 text-xs font-bold text-white">
                    Explore Events
                  </Link>
                </div>
              ) : (
                <div className="grid gap-3 sm:grid-cols-2">
                  {rooms.map((r) => (
                    <Link
                      key={r.slug}
                      prefetch={false}
                      href={`/events/${r.slug}/room`}
                      className="flex items-center justify-between gap-3 rounded-2xl border border-[#e4e6f0] bg-white p-4 transition hover:border-[#5b3df5]"
                    >
                      <div className="min-w-0">
                        <h3 className="truncate text-sm font-extrabold text-[#111319]">{r.title}</h3>
                        <p className="text-xs text-[#5e6473]">{r.subtitle}</p>
                      </div>
                      <span className="shrink-0 rounded-full bg-[#efeafe] px-3 py-1 text-[11px] font-bold text-[#5b3df5]">
                        Open Room →
                      </span>
                    </Link>
                  ))}
                </div>
              )
            ) : tab === "invites" ? (
              <div className="space-y-4">
                <form onSubmit={createPlusOne} className="space-y-3 rounded-2xl border border-[#e4e6f0] bg-white p-4">
                  <h2 className="text-sm font-extrabold text-[#111319]">Generate a Single-Use +1 Invite Link</h2>
                  <select
                    value={selectedEventSlug}
                    onChange={(e) => setSelectedEventSlug(e.target.value)}
                    className="min-h-11 w-full rounded-xl border border-[#d5d8e6] bg-white px-3 text-sm"
                  >
                    <option value="">Select a confirmed event...</option>
                    {rooms.map((r) => (
                      <option key={r.slug} value={r.slug}>
                        {r.title}
                      </option>
                    ))}
                  </select>
                  <input
                    value={guestNote}
                    onChange={(e) => setGuestNote(e.target.value)}
                    maxLength={160}
                    placeholder="Optional note for your friend (e.g. Meet at 8pm!)"
                    className="min-h-11 w-full rounded-xl border border-[#d5d8e6] px-3 text-sm"
                  />
                  <button type="submit" className="min-h-10 rounded-full bg-[#5b3df5] px-5 text-xs font-bold text-white">
                    Create +1 Invite Link
                  </button>
                </form>

                {invites.length === 0 ? (
                  <p className="rounded-2xl bg-white p-6 text-center text-xs text-[#5e6473]">No +1 invite links generated yet.</p>
                ) : (
                  <div className="space-y-2.5">
                    {invites.map((inv) => {
                      const sharePath = `/i/${inv.token}`;
                      return (
                        <div key={inv.id} className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#e4e6f0] bg-white p-4 text-xs">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="font-mono font-bold text-[#111319]">{sharePath}</span>
                              <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                inv.status === "OPEN" ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-600"
                              }`}>
                                {inv.status}
                              </span>
                            </div>
                            <p className="mt-0.5 text-[#5e6473]">{inv.eventSlug}</p>
                          </div>
                          <div className="flex gap-2">
                            <Link prefetch={false} href={sharePath} className="rounded-full border border-[#d5d8e6] px-3 py-1.5 font-bold text-[#111319]">
                              Open
                            </Link>
                            {inv.status === "OPEN" ? (
                              <button
                                type="button"
                                onClick={() => void revokeInvite(inv.token)}
                                className="rounded-full border border-red-200 px-3 py-1.5 font-bold text-red-700"
                              >
                                Revoke
                              </button>
                            ) : null}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ) : (
              notifications.length === 0 ? (
                <p className="rounded-2xl bg-white p-8 text-center text-sm text-[#5e6473]">No notifications yet.</p>
              ) : (
                <ul className="space-y-2.5">
                  {notifications.map((n) => (
                    <li key={n.id} className="rounded-2xl border border-[#e4e6f0] bg-white p-4 text-xs">
                      <p className="font-extrabold text-[#111319]">{n.title}</p>
                      <p className="mt-1 text-[#5e6473]">{n.body}</p>
                    </li>
                  ))}
                </ul>
              )
            )}
          </>
        )}
      </main>
    </div>
  );
}
