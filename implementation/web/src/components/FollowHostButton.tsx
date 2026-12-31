"use client";

import { useCallback, useEffect, useState } from "react";
import { hasSignedInHint, resetClientSession } from "@/lib/clientSession";
import { InlinePhoneOtpGate, type VerifiedPhoneUser } from "./InlinePhoneOtpGate";

export function FollowHostButton({
  organizationId,
  organizationName,
  compact = false
}: {
  organizationId: string;
  organizationName: string;
  compact?: boolean;
}) {
  const [following, setFollowing] = useState(false);
  const [followerCount, setFollowerCount] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [showOtpModal, setShowOtpModal] = useState(false);
  const [verifiedUser, setVerifiedUser] = useState<VerifiedPhoneUser | null>(null);

  useEffect(() => {
    // Only fetch personal follow status automatically when signed in to keep anonymous browsing zero-cost.
    if (!hasSignedInHint()) return;
    fetch(`/api/organisations/${encodeURIComponent(organizationId)}/follow`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!d) return;
        if (typeof d.followerCount === "number") setFollowerCount(d.followerCount);
        setFollowing(Boolean(d.following));
      })
      .catch(() => {});
  }, [organizationId]);

  useEffect(() => {
    if (!showOtpModal) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setShowOtpModal(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [showOtpModal]);

  const sendFollow = useCallback(
    async (desired?: boolean) => {
      const res = await fetch(`/api/organisations/${encodeURIComponent(organizationId)}/follow`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(typeof desired === "boolean" ? { desired } : {})
      });
      const json = await res.json().catch(() => ({}));
      if (res.status === 401) {
        resetClientSession();
        setVerifiedUser(null);
        setShowOtpModal(true);
        return;
      }
      if (!res.ok) {
        setNotice(json?.error ?? "Could not update follow status.");
        return;
      }
      setFollowing(Boolean(json.following));
      if (typeof json.followerCount === "number") setFollowerCount(json.followerCount);
      setNotice(json.following ? `Following ${organizationName}` : null);
    },
    [organizationId, organizationName]
  );

  async function onClick() {
    setNotice(null);
    if (!hasSignedInHint()) {
      setShowOtpModal(true);
      return;
    }
    setBusy(true);
    try {
      await sendFollow();
    } catch {
      setNotice("Network error. Please try again.");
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
        await sendFollow(true);
      } catch {
        setNotice("Verified — tap Follow again to retry.");
      } finally {
        setBusy(false);
      }
    },
    [sendFollow]
  );

  return (
    <div className="inline-flex flex-col items-start gap-1">
      <button
        type="button"
        disabled={busy}
        aria-pressed={following}
        data-testid="follow-host-btn"
        onClick={() => void onClick()}
        className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-full border font-bold transition disabled:opacity-60 ${
          compact ? "px-3.5 py-1.5 text-xs" : "px-4 py-2 text-xs sm:text-sm"
        } ${
          following
            ? "border-[#1f4fe0] bg-[#ebf0ff] text-[#1f4fe0]"
            : "border-[#d5d8e6] bg-white text-[#111319] hover:border-[#1f4fe0]"
        }`}
      >
        <span>{busy ? "Saving…" : following ? "Following ✓" : "Follow Host"}</span>
        {followerCount !== null && followerCount > 0 ? (
          <span className="rounded-full bg-black/5 px-1.5 py-0.5 text-[10px] font-bold">
            {followerCount}
          </span>
        ) : null}
      </button>
      {notice ? (
        <span role="status" className="text-[11px] font-medium text-[#5e6473]">
          {notice}
        </span>
      ) : null}

      {showOtpModal ? (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-[#111319]/60 p-4 backdrop-blur-sm sm:items-center"
          role="dialog"
          aria-modal="true"
          aria-label={`Verify mobile number to follow ${organizationName}`}
          data-testid="follow-otp-modal"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowOtpModal(false);
          }}
        >
          <div className="w-full max-w-md rounded-2xl bg-white p-4 text-[#111319] shadow-2xl">
            <div className="mb-3 flex items-center justify-between gap-2">
              <p className="text-sm font-extrabold text-[#111319]">Follow {organizationName}</p>
              <button
                type="button"
                aria-label="Close follow dialog"
                onClick={() => setShowOtpModal(false)}
                className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full text-slate-500 transition hover:bg-slate-100 hover:text-slate-900"
              >
                ✕
              </button>
            </div>
            <InlinePhoneOtpGate
              title="Verify your mobile number"
              subtitle="Get updates when this host announces new nights."
              actionLabel="Verify & Follow"
              verifiedUser={verifiedUser}
              onVerified={(u) => void handleVerified(u)}
              compact
              testIdPrefix="follow-otp"
            />
          </div>
        </div>
      ) : null}
    </div>
  );
}
