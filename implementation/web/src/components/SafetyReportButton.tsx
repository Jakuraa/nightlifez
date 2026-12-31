"use client";

import { useCallback, useEffect, useState } from "react";
import { hasSignedInHint, resetClientSession } from "@/lib/clientSession";
import { InlinePhoneOtpGate, type VerifiedPhoneUser } from "./InlinePhoneOtpGate";

const REPORT_CATEGORIES = [
  { label: "Safety or venue concern", enumValue: "TRUST_SAFETY", priority: "HIGH" },
  { label: "Harassment or misconduct", enumValue: "TRUST_SAFETY", priority: "URGENT" },
  { label: "Ticketing or refund issue", enumValue: "REFUND", priority: "MEDIUM" },
  { label: "Misleading event listing", enumValue: "DISPUTE", priority: "MEDIUM" },
  { label: "Other concern", enumValue: "TRUST_SAFETY", priority: "MEDIUM" }
] as const;

export function SafetyReportButton({
  contextTitle,
  contextSlug,
  label = "Report a concern / Safety help"
}: {
  contextTitle: string;
  contextSlug: string;
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  const [verifiedUser, setVerifiedUser] = useState<VerifiedPhoneUser | null>(null);
  const [needsAuth, setNeedsAuth] = useState(false);
  const [category, setCategory] = useState<string>(REPORT_CATEGORIES[0].label);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submittedId, setSubmittedId] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setNeedsAuth(!hasSignedInHint() && !verifiedUser);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, verifiedUser]);

  const submitCase = useCallback(async () => {
    setError(null);
    setBusy(true);
    try {
      const trimmed = message.trim();
      if (trimmed.length < 10) {
        setError("Please share a short description (at least 10 characters).");
        return;
      }
      const selected = REPORT_CATEGORIES.find((c) => c.label === category) ?? REPORT_CATEGORIES[0];
      const res = await fetch("/api/support", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          subject: `[Safety] ${selected.label} — ${contextTitle}`.slice(0, 120),
          category: selected.enumValue,
          priority: selected.priority,
          message: `Event/Context: ${contextTitle} (${contextSlug})\nTopic: ${selected.label}\n\n${trimmed}`
        })
      });
      const json = await res.json().catch(() => ({}));
      if (res.status === 401) {
        resetClientSession();
        setVerifiedUser(null);
        setNeedsAuth(true);
        return;
      }
      if (!res.ok) {
        setError(json?.error ?? "Could not submit report right now. Please try again.");
        return;
      }
      setSubmittedId(json?.supportCase?.id ?? "submitted");
      setMessage("");
    } catch {
      setError("Network error submitting report. Please try again.");
    } finally {
      setBusy(false);
    }
  }, [category, contextSlug, contextTitle, message]);

  return (
    <>
      <button
        type="button"
        data-testid="safety-report-btn"
        onClick={() => {
          setSubmittedId(null);
          setError(null);
          setOpen(true);
        }}
        className="inline-flex min-h-[36px] items-center gap-1.5 text-xs font-semibold text-[#5e6473] underline underline-offset-2 transition hover:text-[#dc2626]"
      >
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
        </svg>
        <span>{label}</span>
      </button>

      {open ? (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-[#111319]/60 p-4 backdrop-blur-sm sm:items-center"
          role="dialog"
          aria-modal="true"
          aria-label="Report a concern or request safety help"
          data-testid="safety-report-modal"
          onClick={(e) => {
            if (e.target === e.currentTarget) setOpen(false);
          }}
        >
          <div className="w-full max-w-md rounded-2xl bg-white p-5 text-[#111319] shadow-2xl">
            <div className="mb-3 flex items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-extrabold text-[#111319]">Safety &amp; Support</h3>
                <p className="text-[11px] text-[#5e6473]">Discreetly routed to NIGHTLIFEZ Support</p>
              </div>
              <button
                type="button"
                aria-label="Close safety dialog"
                onClick={() => setOpen(false)}
                className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full text-slate-500 transition hover:bg-slate-100"
              >
                ✕
              </button>
            </div>

            {submittedId ? (
              <div className="space-y-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-xs text-emerald-900" data-testid="safety-report-confirmed">
                <p className="font-bold">Your report has been received.</p>
                <p>
                  Reference: <span className="font-mono font-semibold">{submittedId}</span>. For immediate physical emergencies at a venue, please contact local emergency services (112) or venue security directly.
                </p>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="min-h-[40px] w-full rounded-xl bg-[#111319] px-4 py-2 text-xs font-bold text-white"
                >
                  Done
                </button>
              </div>
            ) : needsAuth ? (
              <InlinePhoneOtpGate
                title="Verify mobile to submit report"
                subtitle="We only use your number to follow up on this safety or support case."
                actionLabel="Verify & Continue"
                verifiedUser={verifiedUser}
                onVerified={(u) => {
                  setVerifiedUser(u);
                  setNeedsAuth(false);
                }}
                compact
                testIdPrefix="safety-otp"
              />
            ) : (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void submitCase();
                }}
                className="space-y-3"
              >
                <label className="block text-xs font-bold text-[#5e6473]">
                  Concern Type
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="mt-1 min-h-11 w-full rounded-xl border border-[#d5d8e6] bg-white px-3 text-sm text-[#111319]"
                  >
                    {REPORT_CATEGORIES.map((c) => (
                      <option key={c.label} value={c.label}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block text-xs font-bold text-[#5e6473]">
                  Details
                  <textarea
                    rows={4}
                    maxLength={1000}
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                    placeholder="Share what happened so our team can review it..."
                    className="mt-1 w-full rounded-xl border border-[#d5d8e6] p-3 text-sm text-[#111319]"
                  />
                </label>

                <p className="text-[11px] text-[#5e6473]">
                  If you are in immediate danger, call <strong>112</strong> or alert venue security immediately.
                </p>

                {error ? (
                  <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">
                    {error}
                  </p>
                ) : null}

                <button
                  type="submit"
                  disabled={busy}
                  data-testid="safety-report-submit"
                  className="min-h-[44px] w-full rounded-xl bg-[#111319] px-4 py-2.5 text-sm font-bold text-white transition hover:bg-[#1f4fe0] disabled:opacity-50"
                >
                  {busy ? "Submitting..." : "Submit Report"}
                </button>
              </form>
            )}
          </div>
        </div>
      ) : null}
    </>
  );
}
