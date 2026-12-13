"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import type { EventRsvpRecord } from "@nightlifez/shared";
import QRCode from "qrcode";
import { InlinePhoneOtpGate, type VerifiedPhoneUser } from "./InlinePhoneOtpGate";
import { hasSignedInHint } from "@/lib/clientSession";

interface RsvpAvailability {
  rsvpEnabled: boolean;
  rsvpCapacity: number | null;
  rsvpMaxGuests: number;
  confirmedGuests: number;
  waitlistedGuests: number;
  checkedInGuests: number;
  remainingSpots: number | null;
}

interface EventRsvpPanelProps {
  eventId: string;
  eventSlug: string;
  eventTitle: string;
  initialEnabled: boolean;
  initialCapacity?: number | null;
  initialMaxGuests?: number;
}

export function EventRsvpPanel({
  eventId,
  eventSlug,
  eventTitle,
  initialEnabled,
  initialCapacity = null,
  initialMaxGuests = 2
}: EventRsvpPanelProps) {
  const [availability, setAvailability] = useState<RsvpAvailability>({
    rsvpEnabled: initialEnabled,
    rsvpCapacity: initialCapacity,
    rsvpMaxGuests: initialMaxGuests,
    confirmedGuests: 0,
    waitlistedGuests: 0,
    checkedInGuests: 0,
    remainingSpots: initialCapacity
  });
  const [guestCount, setGuestCount] = useState(1);
  const [verifiedUser, setVerifiedUser] = useState<VerifiedPhoneUser | null>(null);
  const [showOtpGate, setShowOtpGate] = useState(false);
  const [activeRsvp, setActiveRsvp] = useState<EventRsvpRecord | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const loadAvailability = useCallback(async () => {
    try {
      const res = await fetch(`/api/rsvps?eventId=${encodeURIComponent(eventId)}`, { cache: "no-store" });
      if (res.ok) {
        const data = await res.json();
        if (data.availability) setAvailability(data.availability);
      }
    } catch {
      // ignore transient errors
    }
  }, [eventId]);

  const loadExistingUserRsvp = useCallback(async () => {
    // The visitor's own RSVP: nothing to load for an anonymous browser (no nlz_si hint).
    if (!hasSignedInHint()) return;
    try {
      const res = await fetch("/api/rsvps", { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      const found = (data.rsvps as EventRsvpRecord[] | undefined)?.find(
        (r) =>
          (r.eventId === eventId || r.eventSlug === eventSlug) &&
          r.status !== "CANCELLED" &&
          r.status !== "EXPIRED"
      );
      if (found) setActiveRsvp(found);
    } catch {
      // ignore
    }
  }, [eventId, eventSlug]);

  useEffect(() => {
    if (!initialEnabled) return;
    void loadAvailability();
    void loadExistingUserRsvp();
  }, [initialEnabled, loadAvailability, loadExistingUserRsvp]);

  useEffect(() => {
    if (!activeRsvp?.qrToken) {
      setQrDataUrl(null);
      return;
    }
    QRCode.toDataURL(activeRsvp.qrToken, { width: 220, margin: 1 })
      .then((url) => setQrDataUrl(url))
      .catch(() => setQrDataUrl(null));
  }, [activeRsvp?.qrToken]);

  const submitRsvp = useCallback(async () => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch("/api/rsvps", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ eventSlug, guestCount })
      });
      const data = await res.json();
      if (!res.ok) {
        if (res.status === 401 || data.code === "PHONE_VERIFICATION_REQUIRED") {
          setShowOtpGate(true);
          return;
        }
        throw new Error(data.error ?? "Unable to confirm RSVP.");
      }
      setActiveRsvp(data.rsvp as EventRsvpRecord);
      setShowOtpGate(false);
      setMessage(
        data.rsvp?.status === "WAITLISTED"
          ? "Event RSVP list is currently full — you have been added to the waitlist."
          : "Free RSVP confirmed! Your digital QR pass is ready."
      );
      await loadAvailability();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not complete RSVP.");
    } finally {
      setBusy(false);
    }
  }, [eventSlug, guestCount, loadAvailability]);

  async function handleCancelRsvp() {
    if (!activeRsvp) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/rsvps/${encodeURIComponent(activeRsvp.id)}/cancel`, {
        method: "POST"
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error ?? "Could not cancel RSVP.");
      }
      setActiveRsvp(data.rsvp as EventRsvpRecord);
      setMessage("Your RSVP has been cancelled. Any open spot is released to the waitlist.");
      await loadAvailability();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Cancellation failed.");
    } finally {
      setBusy(false);
    }
  }

  if (!initialEnabled && !availability.rsvpEnabled) {
    return null;
  }

  const isFull =
    availability.remainingSpots !== null && availability.remainingSpots < guestCount;

  return (
    <section
      id="rsvp-panel"
      className="rounded-2xl border border-[#e4e6f0] bg-white p-5 shadow-sm"
      data-testid="event-rsvp-panel"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <span className="inline-flex rounded-full bg-[#EFEAFE] px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wide text-[#5B3DF5]">
            Free RSVP Guestlist
          </span>
          <h3 className="mt-1.5 text-base font-extrabold text-[#111322]">RSVP / Going</h3>
        </div>
        {availability.rsvpCapacity !== null ? (
          <span
            className={`rounded-full px-2.5 py-1 text-xs font-bold ${
              isFull ? "bg-amber-100 text-amber-800" : "bg-emerald-100 text-emerald-800"
            }`}
            data-testid="rsvp-capacity-badge"
          >
            {isFull
              ? `Full · ${availability.waitlistedGuests} waitlisted`
              : `${availability.remainingSpots} spots left`}
          </span>
        ) : (
          <span className="rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-bold text-emerald-800">
            Open RSVP
          </span>
        )}
      </div>

      {error ? (
        <div className="mt-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
          {error}
        </div>
      ) : null}
      {message ? (
        <div className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-900">
          {message}
        </div>
      ) : null}

      {activeRsvp && activeRsvp.status !== "CANCELLED" ? (
        <div className="mt-4 space-y-3 rounded-xl border border-[#e4e6f0] bg-[#f7f6fc] p-4" data-testid="active-rsvp-card">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-600">
              Ref <span className="font-mono text-slate-900">{activeRsvp.referenceCode}</span>
            </span>
            <span
              className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold uppercase ${
                activeRsvp.status === "WAITLISTED"
                  ? "bg-amber-100 text-amber-900"
                  : activeRsvp.status === "CHECKED_IN"
                  ? "bg-indigo-100 text-indigo-900"
                  : "bg-emerald-100 text-emerald-900"
              }`}
              data-testid="rsvp-status-badge"
            >
              {activeRsvp.status}
            </span>
          </div>
          <p className="text-xs text-slate-700">
            <strong>{activeRsvp.guestCount}</strong>{" "}
            {activeRsvp.guestCount === 1 ? "guest" : "guests"} · {activeRsvp.phone}
          </p>
          {activeRsvp.status === "CONFIRMED" && qrDataUrl ? (
            <div className="flex flex-col items-center rounded-xl bg-white p-3">
              <img src={qrDataUrl} alt={`RSVP QR pass for ${eventTitle}`} className="h-36 w-36" />
              <div className="mt-1 font-mono text-xs font-bold text-[#111322]">
                {activeRsvp.passCode}
              </div>
            </div>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Link prefetch={false}
              href="/bookings#my-rsvps"
              className="flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-center text-xs font-semibold text-slate-800 hover:bg-slate-50"
            >
              View in My RSVPs
            </Link>
            {activeRsvp.status !== "CHECKED_IN" ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleCancelRsvp()}
                data-testid="cancel-rsvp-btn"
                className="rounded-xl border border-red-200 bg-white px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50"
              >
                {busy ? "..." : "Cancel RSVP"}
              </button>
            ) : null}
          </div>
        </div>
      ) : (
        <div className="mt-4 space-y-3">
          {availability.rsvpMaxGuests > 1 ? (
            <label className="block text-xs font-semibold text-slate-700">
              Guests
              <select
                value={guestCount}
                onChange={(e) => setGuestCount(Number(e.target.value))}
                data-testid="rsvp-guest-count"
                className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
              >
                {Array.from({ length: availability.rsvpMaxGuests }, (_, i) => i + 1).map((n) => (
                  <option key={n} value={n}>
                    {n} {n === 1 ? "Guest (Just me)" : "Guests"}
                  </option>
                ))}
              </select>
            </label>
          ) : null}

          {showOtpGate && !verifiedUser ? (
            <InlinePhoneOtpGate
              title="Verify mobile number to confirm RSVP"
              subtitle="Instant free guestlist pass via phone OTP — no profile form needed."
              actionLabel={isFull ? "Verify & Join Waitlist" : "Verify & Confirm RSVP"}
              verifiedUser={verifiedUser}
              onSessionChecked={(u) => setVerifiedUser(u)}
              onVerified={(u) => {
                setVerifiedUser(u);
                void submitRsvp();
              }}
              compact
              testIdPrefix="rsvp-otp"
            />
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                if (!verifiedUser) {
                  setShowOtpGate(true);
                  return;
                }
                void submitRsvp();
              }}
              data-testid="submit-rsvp-btn"
              className="w-full rounded-xl bg-[#5B3DF5] py-3 text-sm font-bold text-white transition hover:bg-[#4b2fe0] disabled:opacity-50"
            >
              {busy
                ? "Confirming..."
                : isFull
                ? "Join Free RSVP Waitlist"
                : "RSVP Free · Going"}
            </button>
          )}
          <p className="text-[11px] text-slate-500">
            Free RSVP creates a guestlist pass with QR check-in (separate from paid ticket tiers).
          </p>
        </div>
      )}
    </section>
  );
}
