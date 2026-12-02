"use client";

import { useEffect, useState } from "react";

export interface VerifiedPhoneUser {
  id: string;
  phone: string;
  fullName?: string;
  email?: string;
  role?: string;
}

interface InlinePhoneOtpGateProps {
  title?: string;
  subtitle?: string;
  actionLabel?: string;
  verifiedUser: VerifiedPhoneUser | null;
  onVerified: (user: VerifiedPhoneUser) => void;
  onSessionChecked?: (user: VerifiedPhoneUser | null) => void;
  compact?: boolean;
  testIdPrefix?: string;
}

export function InlinePhoneOtpGate({
  title = "Verify your mobile number to continue",
  subtitle = "Phone OTP is all we need for your pass and receipt — no email, name, or password required.",
  actionLabel = "Verify & Continue",
  verifiedUser,
  onVerified,
  onSessionChecked,
  compact = false,
  testIdPrefix = "inline-otp"
}: InlinePhoneOtpGateProps) {
  const [phone, setPhone] = useState("+91");
  const [code, setCode] = useState("");
  const [channel, setChannel] = useState<"SMS" | "WHATSAPP">("SMS");
  const [challengeId, setChallengeId] = useState<string | null>(null);
  const [step, setStep] = useState<"phone" | "otp">("phone");
  const [syntheticOtp, setSyntheticOtp] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (verifiedUser) return;
    fetch("/api/auth/me", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled) return;
        const user = data?.user && data.user.phone ? (data.user as VerifiedPhoneUser) : null;
        onSessionChecked?.(user);
        if (user) {
          onVerified(user);
        }
      })
      .catch(() => {
        if (!cancelled) onSessionChecked?.(null);
      });
    return () => {
      cancelled = true;
    };
  }, [verifiedUser, onVerified, onSessionChecked]);

  if (verifiedUser) {
    return (
      <div
        className="rounded-xl border border-emerald-200 bg-emerald-50/80 px-3.5 py-2.5 text-xs text-emerald-900"
        data-testid={`${testIdPrefix}-verified`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <span className="font-semibold">Verified mobile:</span>{" "}
            <span className="font-mono">{verifiedUser.phone}</span>
          </div>
          <span className="rounded-full bg-emerald-600 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white">
            Phone Verified
          </span>
        </div>
      </div>
    );
  }

  async function requestOtp(e?: React.FormEvent) {
    e?.preventDefault();
    setError(null);
    setInfo(null);
    setBusy(true);
    try {
      const res = await fetch("/api/auth/otp/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone, purpose: "LOGIN" })
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error ?? "Failed to send OTP.");
      }
      setChallengeId(typeof data.challengeId === "string" ? data.challengeId : null);
      const otpHint =
        typeof data.previewSyntheticOtp === "string"
          ? data.previewSyntheticOtp
          : typeof data.syntheticOtp === "string"
          ? data.syntheticOtp
          : null;
      setSyntheticOtp(otpHint);
      setStep("otp");
      setInfo(
        otpHint
          ? `Test/Demo OTP ready for ${data.maskedPhone ?? phone}.`
          : `6-digit OTP sent via ${channel} to ${data.maskedPhone ?? phone}.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send OTP.");
    } finally {
      setBusy(false);
    }
  }

  async function verifyOtp(e?: React.FormEvent) {
    e?.preventDefault();
    if (!challengeId) {
      setError("Please request an OTP first.");
      return;
    }
    setError(null);
    setInfo(null);
    setBusy(true);
    try {
      const res = await fetch("/api/auth/otp/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ challengeId, code: code.trim() })
      });
      const data = await res.json();
      if (!res.ok || !data.user) {
        throw new Error(data.error ?? "Invalid OTP code.");
      }
      const verified: VerifiedPhoneUser = {
        id: data.user.id,
        phone: data.user.phone,
        fullName: data.user.fullName,
        email: data.user.email,
        role: data.user.role
      };
      onVerified(verified);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Verification failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className={`rounded-2xl border border-[#5B3DF5]/25 bg-[#EFEAFE]/55 ${
        compact ? "p-3.5" : "p-4"
      }`}
      data-testid={`${testIdPrefix}-gate`}
    >
      <div className="mb-2">
        <p className="text-sm font-semibold text-[#111322]">{title}</p>
        <p className="mt-0.5 text-xs text-slate-600">{subtitle}</p>
      </div>

      {error ? (
        <div className="mb-2.5 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
          {error}
        </div>
      ) : null}

      {info ? (
        <div className="mb-2.5 rounded-lg border border-indigo-200 bg-white px-3 py-2 text-xs text-indigo-900">
          {info}
        </div>
      ) : null}

      {step === "phone" ? (
        <div className="space-y-2.5">
          <div className="flex flex-wrap gap-2">
            <input
              type="tel"
              inputMode="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+919876543210"
              aria-label="Mobile number for OTP"
              data-testid={`${testIdPrefix}-phone-input`}
              className="min-w-[180px] flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-[#5B3DF5]"
            />
            <select
              value={channel}
              onChange={(e) => setChannel(e.target.value as "SMS" | "WHATSAPP")}
              aria-label="OTP delivery channel"
              className="rounded-xl border border-slate-300 bg-white px-2.5 py-2 text-xs font-medium text-slate-800"
            >
              <option value="SMS">SMS OTP</option>
              <option value="WHATSAPP">WhatsApp OTP</option>
            </select>
          </div>
          <button
            type="button"
            disabled={busy || phone.trim().length < 8}
            onClick={() => void requestOtp()}
            data-testid={`${testIdPrefix}-send-btn`}
            className="w-full rounded-xl bg-[#5B3DF5] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[#4b2fe0] disabled:opacity-50"
          >
            {busy ? "Sending OTP..." : "Send OTP"}
          </button>
          <p className="text-[11px] text-slate-500">
            By verifying your phone, you consent to receive pass and entry notifications for this action.
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {syntheticOtp ? (
            <div className="flex items-center justify-between rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs text-amber-900">
              <span>Test / Demo OTP:</span>
              <button
                type="button"
                onClick={() => setCode(syntheticOtp)}
                data-testid={`${testIdPrefix}-synthetic-otp`}
                className="font-mono font-bold underline"
              >
                {syntheticOtp} (tap to fill)
              </button>
            </div>
          ) : null}
          <div className="flex gap-2">
            <input
              type="text"
              inputMode="numeric"
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
              placeholder="6-digit OTP"
              aria-label="Enter 6-digit OTP"
              data-testid={`${testIdPrefix}-code-input`}
              className="flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2 font-mono text-sm tracking-widest text-slate-900 outline-none focus:border-[#5B3DF5]"
            />
            <button
              type="button"
              onClick={() => {
                setStep("phone");
                setCode("");
                setError(null);
              }}
              className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Change
            </button>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={busy || code.trim().length < 4}
              onClick={() => void verifyOtp()}
              data-testid={`${testIdPrefix}-verify-btn`}
              className="flex-1 rounded-xl bg-[#5B3DF5] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[#4b2fe0] disabled:opacity-50"
            >
              {busy ? "Verifying..." : actionLabel}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void requestOtp()}
              className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Resend
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
