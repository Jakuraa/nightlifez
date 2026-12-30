"use client";

import { useCallback, useEffect, useState } from "react";
import { hasSignedInHint, resetClientSession } from "@/lib/clientSession";
import { InlinePhoneOtpGate, type VerifiedPhoneUser } from "./InlinePhoneOtpGate";

export function SaveItemButton({
  itemType,
  itemSlug
}: {
  itemType: "event" | "venue" | "movie" | "restaurant" | "activity";
  itemSlug: string;
}) {
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [showOtpModal, setShowOtpModal] = useState(false);
  const [verifiedUser, setVerifiedUser] = useState<VerifiedPhoneUser | null>(null);

  useEffect(() => {
    // Saved items are per user: an anonymous browser (no nlz_si hint) has none to load.
    if (!hasSignedInHint()) return;
    fetch("/api/saved")
      .then((r) => r.json())
      .then((data) => {
        const list = (data?.items ?? []) as { itemType: string; itemSlug: string }[];
        setSaved(list.some((i) => i.itemType === itemType && i.itemSlug === itemSlug));
      })
      .catch(() => {});
  }, [itemType, itemSlug]);

  useEffect(() => {
    if (!showOtpModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setShowOtpModal(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [showOtpModal]);

  const performToggle = useCallback(async () => {
    const res = await fetch("/api/saved", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ itemType, itemSlug })
    });
    const json = await res.json().catch(() => ({}));
    if (res.status === 401) {
      resetClientSession();
      setVerifiedUser(null);
      setShowOtpModal(true);
      return;
    }
    if (!res.ok) {
      setNotice(json?.error ?? "Could not update saved item. Please try again.");
      return;
    }
    const nextSaved = Boolean(json.saved);
    setSaved(nextSaved);
    setNotice(nextSaved ? "Saved to your account" : null);
  }, [itemType, itemSlug]);

  async function toggle() {
    setNotice(null);
    if (!hasSignedInHint()) {
      setShowOtpModal(true);
      return;
    }
    setBusy(true);
    try {
      await performToggle();
    } catch {
      setNotice("Network error while saving. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  const handleVerified = useCallback(
    async (user: VerifiedPhoneUser) => {
      setVerifiedUser(user);
      setShowOtpModal(false);
      setBusy(true);
      setNotice(null);
      try {
        // Avoid accidentally unsaving if the user already saved this item on another device.
        const existingRes = await fetch("/api/saved");
        if (existingRes.ok) {
          const data = await existingRes.json().catch(() => ({}));
          const list = (data?.items ?? []) as { itemType: string; itemSlug: string }[];
          if (list.some((i) => i.itemType === itemType && i.itemSlug === itemSlug)) {
            setSaved(true);
            setNotice("Saved to your account");
            return;
          }
        }
        await performToggle();
      } catch {
        setNotice("Verified, but could not save right now. Tap Save Event to retry.");
      } finally {
        setBusy(false);
      }
    },
    [itemType, itemSlug, performToggle]
  );

  return (
    <div className="inline-flex flex-col items-start gap-1">
      <button
        type="button"
        disabled={busy}
        aria-pressed={saved}
        data-testid="save-item-btn"
        onClick={() => void toggle()}
        className={`min-h-[40px] rounded-full border px-4 py-2 text-xs font-bold transition disabled:opacity-60 ${
          saved
            ? "border-[#5b3df5] bg-[#5b3df5] text-white"
            : "border-white/30 bg-white/10 text-white hover:bg-white/20"
        }`}
      >
        {busy ? "Saving…" : saved ? "Saved ✓" : "Save Event"}
      </button>
      {notice ? (
        <span
          role={notice.toLowerCase().includes("error") || notice.toLowerCase().includes("could not") ? "alert" : "status"}
          data-testid="save-item-notice"
          className={`text-[11px] font-medium ${
            saved && !notice.toLowerCase().includes("error") && !notice.toLowerCase().includes("could not")
              ? "text-emerald-200"
              : "text-[#fca5a5]"
          }`}
        >
          {notice}
        </span>
      ) : null}

      {showOtpModal ? (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-[#111319]/60 p-4 backdrop-blur-sm sm:items-center"
          role="dialog"
          aria-modal="true"
          aria-label="Verify mobile number to save event"
          data-testid="save-otp-modal"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowOtpModal(false);
          }}
        >
          <div className="w-full max-w-md rounded-2xl bg-white p-4 text-[#111319] shadow-2xl">
            <div className="mb-3 flex items-center justify-between gap-2">
              <p className="text-sm font-extrabold text-[#111319]">Save this for later</p>
              <button
                type="button"
                aria-label="Close sign-in dialog"
                onClick={() => setShowOtpModal(false)}
                className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full text-slate-500 transition hover:bg-slate-100 hover:text-slate-900"
              >
                ✕
              </button>
            </div>
            <InlinePhoneOtpGate
              title="Verify your mobile number to save"
              subtitle="One quick WhatsApp OTP keeps your saved events synced across devices."
              actionLabel="Verify & Save"
              verifiedUser={verifiedUser}
              onVerified={(u) => void handleVerified(u)}
              compact
              testIdPrefix="save-otp"
            />
          </div>
        </div>
      ) : null}
    </div>
  );
}
