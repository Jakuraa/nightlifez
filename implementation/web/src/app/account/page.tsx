"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import {
  COUNTRY_DIAL_CODES,
  DEFAULT_COUNTRY_CODE,
  DISCOVERY_CATEGORIES,
  SEED_CITIES,
  type AuthSessionView,
  type OtpRequestResult,
  type OtpVerifyResult,
  type PlatformNotification,
  type QaIdentitySpec,
  type SavedItem,
  type SupportCase
} from "@nightlifez/shared";
import { AdminHeader } from "@/components/AdminHeader";
import { AppHeader } from "@/components/AppHeader";
import { MyPlace } from "@/components/market/Me";
import { MARKET } from "@/lib/market";
import { PartnerHeader } from "@/components/PartnerHeader";
import { PreferredCitySelector } from "@/components/PreferredCitySelector";
import { classifyHost, targetHostForSurface, type HostSurface } from "@/lib/hostRouting";
import { resetClientSession } from "@/lib/clientSession";

type AuthStep = "phone" | "otp" | "onboarding";

export default function Page() { return MARKET ? <MyPlace part="profile" /> : <AccountPage />; }
function AccountPage() {
  const router = useRouter();
  const [session, setSession] = useState<AuthSessionView>({
    user: null,
    assignments: [],
    roles: [],
    workspaces: []
  });
  const [loading, setLoading] = useState(true);

  // Phone-first OTP state
  const [authStep, setAuthStep] = useState<AuthStep>("phone");
  const [countryCode, setCountryCode] = useState(DEFAULT_COUNTRY_CODE);
  const [phoneInput, setPhoneInput] = useState("");
  const [challenge, setChallenge] = useState<OtpRequestResult | null>(null);
  const [otpCode, setOtpCode] = useState("");
  const [resendCountdown, setResendCountdown] = useState(0);
  const [submittingOtp, setSubmittingOtp] = useState(false);

  // Onboarding & profile state
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [citySlug, setCitySlug] = useState("bengaluru");
  const [favoriteCategories, setFavoriteCategories] = useState<string[]>([]);
  const [authError, setAuthError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [openingWorkspaceKey, setOpeningWorkspaceKey] = useState<string | null>(null);
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);
  const [hostSurface, setHostSurface] = useState<HostSurface>("preview");

  useEffect(() => {
    if (typeof window !== "undefined") {
      setHostSurface(classifyHost(window.location.host));
    }
  }, []);

  // Non-prod QA directory
  const [qaDirectory, setQaDirectory] = useState<QaIdentitySpec[]>([]);

  // Authenticated account data
  const [savedItems, setSavedItems] = useState<SavedItem[]>([]);
  const [notifications, setNotifications] = useState<PlatformNotification[]>([]);
  const [cases, setCases] = useState<SupportCase[]>([]);
  const [caseSubject, setCaseSubject] = useState("");
  const [caseMsg, setCaseMsg] = useState("");

  async function refreshAccount() {
    setLoading(true);
    try {
      const [meRes, notifRes] = await Promise.all([
        fetch("/api/auth/me"),
        fetch("/api/notifications")
      ]);
      const meData = (await meRes.json()) as AuthSessionView & { qaDirectoryAvailable?: boolean };
      const notifData = await notifRes.json();
      setSession(meData);
      setNotifications(notifData.notifications ?? []);

      if (meData.qaDirectoryAvailable) {
        const qaRes = await fetch("/api/auth/qa-directory").catch(() => null);
        if (qaRes && qaRes.ok) {
          const qaJson = (await qaRes.json()) as { identities?: QaIdentitySpec[] };
          setQaDirectory(qaJson.identities ?? []);
        }
      } else {
        setQaDirectory([]);
      }

      if (meData.user) {
        setFullName(meData.user.fullName);
        setEmail(meData.user.email ?? "");
        setCitySlug(meData.user.preferredCitySlug);
        setFavoriteCategories(meData.user.favoriteCategories);
        const [savedRes, supRes] = await Promise.all([fetch("/api/saved"), fetch("/api/support")]);
        const savedJson = await savedRes.json();
        const supJson = await supRes.json();
        setSavedItems(savedJson.items ?? []);
        setCases(supJson.cases ?? []);
      } else {
        setSavedItems([]);
        setCases([]);
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refreshAccount();
  }, []);

  useEffect(() => {
    if (resendCountdown <= 0) return;
    const timer = setInterval(() => {
      setResendCountdown((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [resendCountdown]);

  async function handleRequestOtp(e?: React.FormEvent, overridePhone?: string, overrideCountry?: string) {
    if (e) e.preventDefault();
    setAuthError(null);
    setNotice(null);
    setSubmittingOtp(true);
    try {
      const res = await fetch("/api/auth/otp/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          phone: overridePhone ?? phoneInput,
          countryCode: overrideCountry ?? countryCode,
          purpose: "LOGIN"
        })
      });
      const json = await res.json();
      if (!res.ok) {
        setAuthError(json?.error ?? "Could not send verification code.");
        return;
      }
      const data = json as OtpRequestResult;
      setChallenge(data);
      setOtpCode("");
      setResendCountdown(data.resendAfterSeconds ?? 30);
      setNotice(data.message);
      setAuthStep("otp");
    } finally {
      setSubmittingOtp(false);
    }
  }

  async function handleResendOtp() {
    if (!challenge || resendCountdown > 0) return;
    setAuthError(null);
    setSubmittingOtp(true);
    try {
      const res = await fetch("/api/auth/otp/resend", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ challengeId: challenge.challengeId })
      });
      const json = await res.json();
      if (!res.ok) {
        setAuthError(json?.error ?? "Could not resend OTP.");
        if (typeof json?.retryAfterSeconds === "number") {
          setResendCountdown(json.retryAfterSeconds);
        }
        return;
      }
      const data = json as OtpRequestResult;
      setChallenge(data);
      setOtpCode("");
      setResendCountdown(data.resendAfterSeconds ?? 30);
      setNotice(data.message);
    } finally {
      setSubmittingOtp(false);
    }
  }

  async function handleVerifyOtp(e: React.FormEvent) {
    e.preventDefault();
    if (!challenge) return;
    setAuthError(null);
    setNotice(null);
    setSubmittingOtp(true);
    try {
      const res = await fetch("/api/auth/otp/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          challengeId: challenge.challengeId,
          code: otpCode.trim()
        })
      });
      const json = await res.json();
      if (!res.ok) {
        setAuthError(json?.error ?? "Invalid verification code.");
        return;
      }
      resetClientSession(); // signed in: the tab's cached "anonymous" lookup is stale
      const verified = json as OtpVerifyResult;
      if (verified.needsOnboarding) {
        setSession(verified);
        setFullName("");
        setEmail("");
        setFavoriteCategories([]);
        setAuthStep("onboarding");
        setNotice("Phone verified! Complete your profile to continue.");
        return;
      }
      setChallenge(null);
      setOtpCode("");
      setAuthStep("phone");
      await refreshAccount();
      setNotice(verified.isNewUser ? "Welcome to nightlifez!" : "Signed in with verified phone.");
      if (verified.defaultWorkspacePath && verified.defaultWorkspacePath !== "/account") {
        // Keep user on /account if they have multiple workspaces so they can choose,
        // or show instant workspace banner.
      }
    } finally {
      setSubmittingOtp(false);
    }
  }

  async function handleCompleteOnboarding(e: React.FormEvent) {
    e.preventDefault();
    setAuthError(null);
    const res = await fetch("/api/auth/me", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...(fullName.trim() ? { fullName: fullName.trim() } : {}),
        email: email.trim() ? email.trim() : null,
        preferredCitySlug: citySlug,
        ...(favoriteCategories.length > 0 ? { favoriteCategories } : {})
      })
    });
    const json = await res.json();
    if (!res.ok) {
      setAuthError(json?.error ?? "Could not save profile.");
      return;
    }
    setChallenge(null);
    setOtpCode("");
    setAuthStep("phone");
    await refreshAccount();
    setNotice("Profile completed! Your nightlifez account is ready.");
  }

  async function handleSkipOnboarding() {
    setAuthError(null);
    setChallenge(null);
    setOtpCode("");
    setAuthStep("phone");
    await refreshAccount();
    setNotice("Signed in with your verified phone number.");
  }

  async function handleSignOut(allSessions = false) {
    resetClientSession();
    await fetch("/api/auth/signout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ allSessions })
    });
    setChallenge(null);
    setOtpCode("");
    setAuthStep("phone");
    setNotice(null);
    setAuthError(null);
    await refreshAccount();
  }

  async function savePreferences(e: React.FormEvent) {
    e.preventDefault();
    setNotice(null);
    setAuthError(null);
    const res = await fetch("/api/auth/me", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...(fullName.trim() ? { fullName: fullName.trim() } : {}),
        email: email.trim() ? email.trim() : null,
        preferredCitySlug: citySlug,
        favoriteCategories
      })
    });
    const json = await res.json();
    if (!res.ok) {
      setAuthError(json?.error ?? "Could not update profile.");
      return;
    }
    if (typeof document !== "undefined" && citySlug) {
      document.cookie = `nlz_preferred_city=${encodeURIComponent(citySlug)}; path=/; max-age=2592000; samesite=lax`;
    }
    await refreshAccount();
    setNotice("Profile & preferences saved.");
  }

  async function submitSupportCase(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/support", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        subject: caseSubject,
        category: "BOOKING",
        priority: "MEDIUM",
        message: caseMsg
      })
    });
    if (res.ok) {
      setCaseSubject("");
      setCaseMsg("");
      await refreshAccount();
      setNotice("Support case submitted.");
    }
  }

  function toggleCategory(key: string) {
    setFavoriteCategories((prev) =>
      prev.includes(key) ? prev.filter((c) => c !== key) : [...prev, key]
    );
  }

  async function openWorkspacePath(wsKey: string, targetPath: string) {
    if (openingWorkspaceKey) return;
    setWorkspaceError(null);
    setAuthError(null);
    setOpeningWorkspaceKey(wsKey);

    const destSurface: "public" | "admin" | "partner" =
      targetPath.startsWith("/admin")
        ? "admin"
        : targetPath.startsWith("/organiser") ||
          targetPath.startsWith("/promoter") ||
          targetPath.startsWith("/venue-portal") ||
          targetPath.startsWith("/staff")
        ? "partner"
        : "public";

    const currentHost = typeof window !== "undefined" ? window.location.host.toLowerCase() : "";
    const currentHostname = typeof window !== "undefined" ? window.location.hostname.toLowerCase() : "";
    const isLocalhostSimulation = currentHostname === "localhost" || currentHostname.endsWith(".localhost");
    const targetHost = currentHost ? targetHostForSurface(destSurface, currentHost) : "";

    try {
      if (
        (hostSurface === "preview" && !isLocalhostSimulation) ||
        hostSurface === "demo" ||
        hostSurface === destSurface ||
        (targetHost && targetHost === currentHost)
      ) {
        router.push(targetPath);
        return;
      }

      const res = await fetch("/api/auth/host-handoff", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetSurface: destSurface, targetPath })
      });
      const json = (await res.json().catch(() => null)) as { redirectUrl?: string; error?: string } | null;
      if (res.ok && json?.redirectUrl) {
        window.location.assign(json.redirectUrl);
        return;
      }
      const errMsg =
        res.status === 401
          ? "Your session expired. Sign in again to open this workspace."
          : json?.error ?? "Could not open this workspace. Your permissions may have changed.";
      setWorkspaceError(errMsg);
      if (res.status === 401 || res.status === 403) {
        void refreshAccount();
      }
    } catch {
      setWorkspaceError("Unable to open workspace right now. Check your connection and try again.");
    } finally {
      setOpeningWorkspaceKey(null);
    }
  }

  const workspaces = session.workspaces ?? [];

  return (
    <div className="min-h-screen pb-14">
      {hostSurface === "admin" ? (
        <AdminHeader activePath="/account" />
      ) : hostSurface === "partner" ? (
        <PartnerHeader surfaceLabel="Partner Account & Sessions" />
      ) : (
        <AppHeader cities={SEED_CITIES} selectedCity={citySlug} />
      )}

      <main className="mx-auto max-w-4xl space-y-6 px-3 py-6 sm:px-6">
        {loading ? (
          <div className="rounded-3xl border border-[#e4e6f0] bg-white p-8 text-sm text-[#5e6473]">
            Loading session...
          </div>
        ) : authStep === "onboarding" && session.user ? (
          <section className="mx-auto max-w-md rounded-3xl border border-[#e4e6f0] bg-white p-6 shadow-sm">
            <span className="inline-block rounded-full bg-[#dcfce7] px-3 py-1 text-[11px] font-bold text-[#16a34a]">
              Phone Verified · {session.user.phone}
            </span>
            <h1 className="mt-3 text-2xl font-extrabold text-[#111319]">Complete your profile (Optional)</h1>
            <p className="mt-1 text-xs text-[#5e6473]">
              Name and email are optional — you can skip for now and continue with only your verified phone number.
            </p>
            <form onSubmit={handleCompleteOnboarding} className="mt-5 space-y-4">
              <label className="block text-xs font-bold text-[#5e6473]">
                Full Name (Optional)
                <input
                  type="text"
                  maxLength={80}
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Asha Rao"
                  className="mt-1 w-full rounded-xl border border-[#e4e6f0] px-3 py-2.5 text-sm text-[#111319]"
                />
              </label>
              <label className="block text-xs font-bold text-[#5e6473]">
                Email Address (Optional)
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="asha@example.com"
                  className="mt-1 w-full rounded-xl border border-[#e4e6f0] px-3 py-2.5 text-sm text-[#111319]"
                />
              </label>
              <div className="block text-xs font-bold text-[#5e6473]">
                <span className="mb-1 block">Preferred City</span>
                <PreferredCitySelector
                  value={citySlug}
                  onChange={setCitySlug}
                  testIdPrefix="onboarding-city"
                />
              </div>
              <div className="block text-xs font-bold text-[#5e6473]">
                <span className="mb-1 block">Discovery Interests (Optional)</span>
                <p className="mb-2 text-[11px] font-normal text-[#5e6473]">
                  Pick categories you enjoy to lightly highlight matching events on your feed.
                </p>
                <div className="flex flex-wrap gap-2" data-testid="onboarding-interests">
                  {DISCOVERY_CATEGORIES.map((cat) => {
                    const active = favoriteCategories.includes(cat.key);
                    return (
                      <button
                        key={cat.key}
                        type="button"
                        aria-pressed={active}
                        onClick={() => toggleCategory(cat.key)}
                        className={`min-h-[36px] rounded-full border px-3 py-1 text-xs font-bold transition ${
                          active
                            ? "border-[#5b3df5] bg-[#efeafe] text-[#5b3df5]"
                            : "border-[#e4e6f0] bg-[#f6f7fb] text-[#5e6473] hover:border-[#5b3df5]"
                        }`}
                      >
                        {cat.label}
                      </button>
                    );
                  })}
                </div>
              </div>
              {authError ? (
                <p role="alert" className="text-xs font-bold text-[#dc2626]">
                  {authError}
                </p>
              ) : null}
              <div className="flex flex-col gap-2">
                <button
                  type="submit"
                  className="w-full rounded-xl nlz-rgb px-6 py-3 text-sm font-bold text-white hover:bg-[#173bb0]"
                >
                  Finish &amp; Continue
                </button>
                <button
                  type="button"
                  data-testid="skip-onboarding-btn"
                  onClick={() => void handleSkipOnboarding()}
                  className="w-full rounded-xl border border-[#e4e6f0] bg-[#f8f9fc] px-6 py-2.5 text-xs font-bold text-[#111319] hover:border-[#111319]"
                >
                  Skip for now
                </button>
              </div>
            </form>
          </section>
        ) : !session.user ? (
          <div className="space-y-6">
            <section className="mx-auto max-w-md rounded-3xl border border-[#e4e6f0] bg-white p-6 shadow-sm">
              <span className="inline-block rounded-full bg-[#ebf0ff] px-3 py-1 text-[11px] font-bold text-[#1f4fe0]">
                nightlifez Unified Login
              </span>
              <h1 className="mt-2 text-2xl font-extrabold text-[#111319]">
                {authStep === "phone" ? "Log in or sign up" : "Verify via WhatsApp OTP"}
              </h1>
              <p className="mt-1 text-xs text-[#5e6473]">
                {authStep === "phone"
                  ? "WhatsApp OTP login for attendees, organisers, venue managers, gate staff, and operations."
                  : `Enter the 6-digit WhatsApp verification code sent to ${challenge?.maskedPhone ?? "your phone"}.`}
              </p>

              {authStep === "phone" ? (
                <form onSubmit={(e) => void handleRequestOtp(e)} className="mt-5 space-y-4">
                  <div>
                    <label htmlFor="nlz-phone-input" className="block text-xs font-bold text-[#5e6473]">
                      Mobile Number
                    </label>
                    <div className="mt-1.5 flex gap-2">
                      <select
                        aria-label="Country code"
                        value={countryCode}
                        onChange={(e) => setCountryCode(e.target.value)}
                        className="rounded-xl border border-[#e4e6f0] bg-[#f6f7fb] px-2.5 py-2.5 text-sm font-bold text-[#111319]"
                      >
                        {COUNTRY_DIAL_CODES.map((c) => (
                          <option key={c.code} value={c.code}>
                            {c.flag} {c.code}
                          </option>
                        ))}
                      </select>
                      <input
                        id="nlz-phone-input"
                        type="tel"
                        inputMode="tel"
                        autoComplete="tel-national"
                        required
                        value={phoneInput}
                        onChange={(e) => setPhoneInput(e.target.value)}
                        placeholder="98765 00001"
                        className="min-w-0 flex-1 rounded-xl border border-[#e4e6f0] px-3.5 py-2.5 text-sm font-semibold text-[#111319] focus:border-[#1f4fe0] focus:outline-none"
                      />
                    </div>
                  </div>

                  {authError ? (
                    <p role="alert" className="rounded-xl bg-[#fee2e2] px-3 py-2 text-xs font-bold text-[#dc2626]">
                      {authError}
                    </p>
                  ) : null}

                  <button
                    type="submit"
                    disabled={submittingOtp || phoneInput.trim().length < 6}
                    className="w-full rounded-xl nlz-rgb px-6 py-3 text-sm font-bold text-white hover:bg-[#173bb0] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {submittingOtp ? "Sending OTP..." : "Continue"}
                  </button>

                  <p className="text-center text-[11px] leading-relaxed text-[#5e6473]">
                    By continuing, you agree to nightlifez&apos;s{" "}
                    <Link href="/terms" className="font-semibold text-[#1f4fe0] underline">
                      Terms of Service
                    </Link>{" "}
                    and{" "}
                    <Link href="/privacy" className="font-semibold text-[#1f4fe0] underline">
                      Privacy Policy
                    </Link>
                    .
                  </p>
                </form>
              ) : (
                <form onSubmit={(e) => void handleVerifyOtp(e)} className="mt-5 space-y-4">
                  <div className="flex items-center justify-between rounded-xl bg-[#f6f7fb] px-3 py-2 text-xs">
                    <span className="font-bold text-[#111319]">{challenge?.maskedPhone}</span>
                    <button
                      type="button"
                      onClick={() => {
                        setAuthStep("phone");
                        setChallenge(null);
                        setOtpCode("");
                        setAuthError(null);
                        setNotice(null);
                      }}
                      className="font-bold text-[#1f4fe0] hover:underline"
                    >
                      Change phone number
                    </button>
                  </div>

                  {challenge?.previewSyntheticOtp ? (
                    <div className="flex items-center justify-between rounded-xl border border-[#c7d6ff] bg-[#f5f8ff] px-3 py-2 text-xs">
                      <div>
                        <span className="font-bold text-[#1f4fe0]">Preview QA Synthetic OTP: </span>
                        <code data-testid="preview-synthetic-otp" className="font-mono font-extrabold text-[#111319]">
                          {challenge.previewSyntheticOtp}
                        </code>
                      </div>
                      <button
                        type="button"
                        onClick={() => setOtpCode(challenge.previewSyntheticOtp ?? "")}
                        className="rounded-lg nlz-rgb px-2.5 py-1 text-[11px] font-bold text-white"
                      >
                        Fill OTP
                      </button>
                    </div>
                  ) : null}

                  <div>
                    <label htmlFor="nlz-otp-input" className="block text-xs font-bold text-[#5e6473]">
                      6-Digit Verification Code
                    </label>
                    <input
                      id="nlz-otp-input"
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      pattern="\d{6}"
                      maxLength={6}
                      required
                      value={otpCode}
                      onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                      placeholder="••••••"
                      className="mt-1.5 w-full rounded-xl border border-[#e4e6f0] px-4 py-3 text-center font-mono text-xl font-extrabold tracking-[0.4em] text-[#111319] focus:border-[#1f4fe0] focus:outline-none"
                    />
                  </div>

                  {authError ? (
                    <p role="alert" className="rounded-xl bg-[#fee2e2] px-3 py-2 text-xs font-bold text-[#dc2626]">
                      {authError}
                    </p>
                  ) : null}
                  {notice ? (
                    <p role="status" className="rounded-xl bg-[#dcfce7] px-3 py-2 text-xs font-bold text-[#16a34a]">
                      {notice}
                    </p>
                  ) : null}

                  <button
                    type="submit"
                    disabled={submittingOtp || otpCode.length !== 6}
                    className="w-full rounded-xl nlz-rgb px-6 py-3 text-sm font-bold text-white hover:bg-[#173bb0] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {submittingOtp ? "Verifying..." : "Verify & Continue"}
                  </button>

                  <div className="flex items-center justify-between text-xs text-[#5e6473]">
                    <span>Expires in 5 minutes</span>
                    <button
                      type="button"
                      disabled={resendCountdown > 0 || submittingOtp}
                      onClick={() => void handleResendOtp()}
                      className="font-bold text-[#1f4fe0] disabled:text-[#9ca3af]"
                    >
                      {resendCountdown > 0 ? `Resend OTP in ${resendCountdown}s` : "Resend OTP"}
                    </button>
                  </div>
                </form>
              )}
            </section>

            {qaDirectory.length > 0 ? (
              <section
                data-testid="qa-identity-directory"
                className="rounded-3xl border border-[#e4e6f0] bg-white p-5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="inline-block rounded-full bg-[#fef3c7] px-2.5 py-0.5 text-[10px] font-bold text-[#92400e]">
                      NON-PRODUCTION QA DIRECTORY
                    </span>
                    <h2 className="mt-1 text-base font-extrabold text-[#111319]">
                      Synthetic Role Identities ({qaDirectory.length} roles)
                    </h2>
                  </div>
                  <p className="text-xs text-[#5e6473]">
                    Click any identity to prefill phone and request a synthetic preview OTP.
                  </p>
                </div>
                <div className="mt-4 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                  {qaDirectory.map((qa) => (
                    <div
                      key={qa.id}
                      className="flex flex-col justify-between rounded-2xl border border-[#e4e6f0] bg-[#f8f9fc] p-3 text-xs"
                    >
                      <div>
                        <div className="font-extrabold text-[#111319]">{qa.fullName}</div>
                        <div className="mt-0.5 font-mono text-[11px] text-[#1f4fe0]">{qa.phone}</div>
                        <div className="text-[11px] text-[#5e6473]">{qa.email}</div>
                        <div className="mt-1.5 flex flex-wrap gap-1">
                          {qa.roles.map((r) => (
                            <span
                              key={r.id}
                              className="rounded-full bg-[#ebf0ff] px-2 py-0.5 text-[10px] font-bold text-[#1f4fe0]"
                            >
                              {r.role}
                              {r.organizationId ? ` · ${r.organizationId.replace("org-", "")}` : ""}
                            </span>
                          ))}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setCountryCode("+91");
                          const localDigits = qa.phone.replace(/^\+91/, "");
                          setPhoneInput(localDigits);
                          void handleRequestOtp(undefined, localDigits, "+91");
                        }}
                        className="mt-3 rounded-xl border border-[#1f4fe0] bg-white px-3 py-1.5 text-[11px] font-bold text-[#1f4fe0] hover:bg-[#ebf0ff]"
                      >
                        Use Phone &amp; Send OTP
                      </button>
                    </div>
                  ))}
                </div>
              </section>
            ) : null}
          </div>
        ) : (
          <>
            <section className="rounded-3xl border border-[#e4e6f0] bg-white p-6">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    {session.roles.map((role) => (
                      <span
                        key={role}
                        className="rounded-full bg-[#ebf0ff] px-2.5 py-0.5 text-[11px] font-bold text-[#1f4fe0]"
                      >
                        {role}
                      </span>
                    ))}
                  </div>
                  <h1 className="mt-2 text-2xl font-extrabold text-[#111319]">
                    {session.user.fullName}
                  </h1>
                  <p className="text-xs text-[#5e6473]">
                    {session.user.phone ?? "No phone"}
                    {session.user.email ? ` · ${session.user.email}` : " · Phone-first account"}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void handleSignOut(false)}
                    className="rounded-xl border border-[#e4e6f0] px-4 py-2 text-xs font-bold text-[#5e6473] hover:border-[#111319]"
                  >
                    Sign Out
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSignOut(true)}
                    className="rounded-xl border border-[#fecaca] px-3 py-2 text-xs font-bold text-[#dc2626] hover:bg-[#fee2e2]"
                  >
                    Revoke All Devices
                  </button>
                </div>
              </div>

              {notice ? (
                <p role="status" className="mt-3 rounded-xl bg-[#dcfce7] px-3 py-2 text-xs font-bold text-[#16a34a]">
                  {notice}
                </p>
              ) : null}
              {authError ? (
                <p role="alert" className="mt-3 rounded-xl bg-[#fee2e2] px-3 py-2 text-xs font-bold text-[#dc2626]">
                  {authError}
                </p>
              ) : null}

              {/* Unified Workspace & Role Context Switcher */}
              <div className="mt-5 rounded-2xl border border-[#e4e6f0] bg-[#f8f9fc] p-4" data-testid="permitted-workspaces">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-extrabold text-[#111319]">
                    Permitted Workspaces ({workspaces.length})
                  </div>
                  {session.user.status === "SUSPENDED" ? (
                    <span className="rounded-full bg-rose-100 px-2.5 py-0.5 text-[10px] font-bold text-rose-700">
                      Account suspended
                    </span>
                  ) : null}
                </div>
                {workspaceError ? (
                  <p
                    role="alert"
                    data-testid="workspace-nav-error"
                    className="mt-2.5 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700"
                  >
                    {workspaceError}
                  </p>
                ) : null}
                <div className="mt-2.5 grid gap-2.5 sm:grid-cols-2">
                  {workspaces.map((ws) => {
                    const href =
                      ws.path === "/organiser" && ws.organizationId
                        ? `/organiser?org=${encodeURIComponent(ws.organizationId)}`
                        : ws.path === "/venue-portal" && ws.venueSlug
                        ? `/venue-portal?venue=${encodeURIComponent(ws.venueSlug)}`
                        : ws.path === "/staff" && ws.eventId
                        ? `/staff?event=${encodeURIComponent(ws.eventId)}`
                        : ws.path;
                    const isOpening = openingWorkspaceKey === ws.key;
                    return (
                      <button
                        key={ws.key}
                        type="button"
                        disabled={Boolean(openingWorkspaceKey)}
                        data-testid={`open-workspace-${ws.key}`}
                        onClick={() => void openWorkspacePath(ws.key, href)}
                        className="flex min-h-12 w-full min-w-0 items-center justify-between gap-3 rounded-xl border border-[#e4e6f0] bg-white px-3.5 py-2.5 text-left transition hover:border-[#1f4fe0] disabled:opacity-60"
                      >
                        <div className="min-w-0">
                          <div className="truncate text-xs font-extrabold text-[#111319]">{ws.label}</div>
                          <div className="truncate text-[11px] text-[#5e6473]">
                            {ws.path}
                            {ws.eventId ? ` · ${ws.eventId}` : ""}
                            {ws.venueSlug ? ` · ${ws.venueSlug}` : ""}
                          </div>
                        </div>
                        <span className="shrink-0 text-xs font-bold text-[#1f4fe0]">
                          {isOpening ? "Opening…" : "Open →"}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <form onSubmit={savePreferences} className="mt-5 space-y-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <label className="block text-xs font-bold text-[#5e6473]">
                    Full Name
                    <input
                      type="text"
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      className="mt-1 min-h-11 w-full rounded-xl border border-[#e4e6f0] px-3 py-2 text-sm text-[#111319]"
                    />
                  </label>
                  <label className="block text-xs font-bold text-[#5e6473]">
                    Contact Email (Optional)
                    <input
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="optional@example.com"
                      className="mt-1 min-h-11 w-full rounded-xl border border-[#e4e6f0] px-3 py-2 text-sm text-[#111319]"
                    />
                  </label>
                  <div className="block text-xs font-bold text-[#5e6473] sm:col-span-2">
                    <span className="mb-1 block">Preferred City</span>
                    <PreferredCitySelector
                      value={citySlug}
                      onChange={setCitySlug}
                      testIdPrefix="preferred-city"
                    />
                  </div>
                </div>

                <div>
                  <div className="text-xs font-bold text-[#5e6473]">Discovery Interests</div>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {DISCOVERY_CATEGORIES.map((cat) => {
                      const active = favoriteCategories.includes(cat.key);
                      return (
                        <button
                          key={cat.key}
                          type="button"
                          onClick={() => toggleCategory(cat.key)}
                          className={`rounded-full border px-3 py-1 text-xs font-bold ${
                            active
                              ? "border-[#1f4fe0] bg-[#ebf0ff] text-[#1f4fe0]"
                              : "border-[#e4e6f0] bg-[#f6f7fb] text-[#5e6473]"
                          }`}
                        >
                          {cat.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <button
                  type="submit"
                  className="rounded-xl nlz-rgb px-5 py-2.5 text-sm font-bold text-white"
                >
                  Save Profile &amp; Preferences
                </button>
              </form>
            </section>

            {/* Quick Links */}
            <section className="grid gap-3 sm:grid-cols-2">
              <Link prefetch={false}
                href={`/bookings${session.user.email ? `?email=${encodeURIComponent(session.user.email)}` : ""}`}
                className="rounded-2xl border border-[#e4e6f0] bg-white p-4 hover:border-[#1f4fe0]"
              >
                <div className="text-sm font-extrabold text-[#111319]">Ticket Wallet →</div>
                <p className="mt-1 text-xs text-[#5e6473]">QR passes, cancellations &amp; refunds</p>
              </Link>
              <Link prefetch={false} href="/search" className="rounded-2xl border border-[#e4e6f0] bg-white p-4 hover:border-[#1f4fe0]">
                <div className="text-sm font-extrabold text-[#111319]">Discover Events &amp; Dining →</div>
                <p className="mt-1 text-xs text-[#5e6473]">Browse live events, venues, and offers</p>
              </Link>
            </section>

            <div className="grid gap-6 md:grid-cols-2">
              <section className="rounded-3xl border border-[#e4e6f0] bg-white p-5">
                <h2 className="text-lg font-extrabold text-[#111319]">
                  Saved Items ({savedItems.length})
                </h2>
                <div className="mt-3 space-y-2 text-xs">
                  {savedItems.length === 0 ? (
                    <p className="text-[#5e6473]">No saved items yet.</p>
                  ) : (
                    savedItems.map((item) => (
                      <div key={item.id} className="rounded-xl bg-[#f6f7fb] px-3 py-2">
                        {item.itemType}: {item.itemSlug}
                      </div>
                    ))
                  )}
                </div>

                <h3 className="mt-5 text-sm font-extrabold text-[#111319]">
                  Notifications ({notifications.length})
                </h3>
                <div className="mt-2 space-y-2 text-xs">
                  {notifications.slice(0, 4).map((n) => (
                    <div key={n.id} className="rounded-xl bg-[#f6f7fb] p-3">
                      <div className="font-bold text-[#111319]">{n.title}</div>
                      <p className="mt-0.5 text-[#5e6473]">{n.body}</p>
                    </div>
                  ))}
                </div>
              </section>

              <section className="rounded-3xl border border-[#e4e6f0] bg-white p-5">
                <h2 className="text-lg font-extrabold text-[#111319]">
                  Support &amp; Helpdesk ({cases.length})
                </h2>
                <form onSubmit={submitSupportCase} className="mt-3 space-y-3">
                  <input
                    type="text"
                    required
                    value={caseSubject}
                    onChange={(e) => setCaseSubject(e.target.value)}
                    placeholder="Issue subject (e.g. Refund status)"
                    className="w-full rounded-xl border border-[#e4e6f0] px-3 py-2 text-xs"
                  />
                  <textarea
                    required
                    value={caseMsg}
                    onChange={(e) => setCaseMsg(e.target.value)}
                    placeholder="Describe your issue..."
                    rows={3}
                    className="w-full rounded-xl border border-[#e4e6f0] px-3 py-2 text-xs"
                  />
                  <button
                    type="submit"
                    className="rounded-xl bg-[#111319] px-4 py-2 text-xs font-bold text-white"
                  >
                    Submit Support Case
                  </button>
                </form>
                <div className="mt-4 space-y-2 text-xs">
                  {cases.map((c) => (
                    <div key={c.id} className="rounded-xl bg-[#f6f7fb] p-3">
                      <div className="flex justify-between font-bold text-[#111319]">
                        <span>{c.subject}</span>
                        <span>{c.status}</span>
                      </div>
                      <p className="mt-1 text-[#5e6473]">{c.notes[0]?.text}</p>
                    </div>
                  ))}
                </div>
              </section>

              <section data-testid="account-legal-links" className="rounded-3xl border border-[#e4e6f0] bg-white p-5">
                <h2 className="text-lg font-extrabold text-[#111319]">Privacy &amp; your data</h2>
                <nav aria-label="Account legal links" className="mt-3 flex flex-wrap gap-4 text-sm font-semibold text-[#1f4fe0]">
                  <Link href="/privacy" className="underline">Privacy Policy</Link>
                  <Link href="/terms" className="underline">Terms of Service</Link>
                  <Link href="/data-deletion" className="underline">Delete my data</Link>
                </nav>
              </section>
            </div>
          </>
        )}
      </main>
    </div>
  );
}
