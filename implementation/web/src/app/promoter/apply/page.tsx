"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import type { CreatorApplication } from "@nightlifez/shared";
import { InlinePhoneOtpGate, type VerifiedPhoneUser } from "@/components/InlinePhoneOtpGate";
import { PartnerHeader } from "@/components/PartnerHeader";

export default function PromoterApplyPage() {
  const [verifiedUser, setVerifiedUser] = useState<VerifiedPhoneUser | null>(null);
  const [application, setApplication] = useState<CreatorApplication | null>(null);
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [primaryPlatform, setPrimaryPlatform] = useState<"INSTAGRAM" | "YOUTUBE" | "OTHER">("INSTAGRAM");
  const [instagramUrl, setInstagramUrl] = useState("");
  const [youtubeUrl, setYoutubeUrl] = useState("");
  const [followerCount, setFollowerCount] = useState("15000");
  const [avgViews, setAvgViews] = useState("4500");
  const [niche, setNiche] = useState("Nightlife, Electronic Music & City Guides");
  const [bio, setBio] = useState("");
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadExisting = useCallback(async () => {
    setLoading(true);
    try {
      const [meRes, appRes] = await Promise.all([
        fetch("/api/auth/me", { cache: "no-store" }),
        fetch("/api/promoter/apply", { cache: "no-store" })
      ]);
      if (meRes.ok) {
        const me = await meRes.json();
        if (me?.user?.phone) {
          setVerifiedUser({
            id: me.user.id,
            phone: me.user.phone,
            fullName: me.user.fullName,
            email: me.user.email
          });
        }
      }
      if (appRes.ok) {
        const appData = await appRes.json();
        if (appData?.application) {
          setApplication(appData.application as CreatorApplication);
        }
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadExisting();
  }, [loadExisting]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    if (!verifiedUser) {
      setError("Please verify your mobile number via OTP above before submitting.");
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch("/api/promoter/apply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          displayName,
          email,
          primaryPlatform,
          instagramUrl: instagramUrl.trim() || undefined,
          youtubeUrl: youtubeUrl.trim() || undefined,
          followerCount: Number(followerCount) || 0,
          avgViews: Number(avgViews) || 0,
          niche,
          bio,
          termsAccepted
        })
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json?.error ?? "Unable to submit application.");
      }
      setApplication(json.application as CreatorApplication);
      setNotice("Application submitted! Track your approval status below.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not submit application.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen pb-16">
      <PartnerHeader surfaceLabel="Creator & Promoter Affiliate Program" />
      <main className="mx-auto max-w-3xl space-y-6 px-3 py-6 sm:px-6">
        <section className="rounded-3xl border border-[#e4e6f0] bg-white p-6 shadow-sm">
          <span className="inline-flex rounded-full bg-[#efeafe] px-3 py-1 text-xs font-bold text-[#5b3df5]">
            nightlifez Creator Network · Public Self-Onboarding
          </span>
          <h1 className="mt-2 text-2xl font-extrabold text-[#111322]">
            Apply as an Affiliate Promoter or Creator
          </h1>
          <p className="mt-1 text-sm text-[#5e6473]">
            Verify your phone number, link your Instagram or YouTube profile, and get approved by organisers to promote events with verified referral links and tracked commissions.
          </p>
        </section>

        <section className="rounded-2xl border border-[#e4e6f0] bg-white p-5">
          <InlinePhoneOtpGate
            title="Step 1 · Mobile Number Verification"
            subtitle="Phone OTP secures your creator payout identity and application tracking."
            verifiedUser={verifiedUser}
            onVerified={(u) => {
              setVerifiedUser(u);
              void loadExisting();
            }}
            testIdPrefix="creator-apply-otp"
          />
        </section>

        {loading ? (
          <div className="rounded-2xl border border-[#e4e6f0] bg-white p-6 text-sm text-[#5e6473]">
            Checking application status...
          </div>
        ) : application ? (
          <section
            className="space-y-4 rounded-3xl border border-[#e4e6f0] bg-white p-6 shadow-sm"
            data-testid="creator-application-status"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-extrabold text-[#111322]">
                Your Creator Application Status
              </h2>
              <span
                className={`rounded-full px-3 py-1 text-xs font-extrabold uppercase ${
                  application.status === "APPROVED"
                    ? "bg-emerald-100 text-emerald-900"
                    : application.status === "UNDER_REVIEW" || application.status === "APPLIED"
                    ? "bg-amber-100 text-amber-900"
                    : "bg-rose-100 text-rose-900"
                }`}
                data-testid="creator-status-badge"
              >
                {application.status}
              </span>
            </div>
            <div className="grid gap-3 rounded-2xl bg-[#f7f6fc] p-4 text-xs sm:grid-cols-2">
              <div>
                <span className="text-[#5e6473]">Creator Name:</span>{" "}
                <strong className="text-[#111322]">{application.displayName}</strong>
              </div>
              <div>
                <span className="text-[#5e6473]">Primary Channel:</span>{" "}
                <strong className="text-[#111322]">{application.primaryPlatform}</strong>
              </div>
              <div>
                <span className="text-[#5e6473]">Followers:</span>{" "}
                <strong className="text-[#111322]">{application.followerCount.toLocaleString("en-IN")}</strong>
              </div>
              <div>
                <span className="text-[#5e6473]">Avg Reach / Views:</span>{" "}
                <strong className="text-[#111322]">{application.avgViews.toLocaleString("en-IN")}</strong>
              </div>
            </div>
            {application.reviewNotes ? (
              <p className="rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-2.5 text-xs text-indigo-950">
                <strong>Reviewer Note:</strong> {application.reviewNotes}
              </p>
            ) : null}
            {application.status === "APPROVED" ? (
              <Link
                href="/promoter"
                className="inline-block rounded-xl bg-[#5b3df5] px-5 py-2.5 text-sm font-bold text-white"
              >
                Open Creator &amp; Promoter Workspace →
              </Link>
            ) : null}
          </section>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4 rounded-3xl border border-[#e4e6f0] bg-white p-6 shadow-sm">
            <h2 className="text-lg font-extrabold text-[#111322]">Step 2 · Creator Profile &amp; Channels</h2>
            {error ? (
              <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2 text-xs font-semibold text-red-700">
                {error}
              </div>
            ) : null}
            {notice ? (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-semibold text-emerald-900">
                {notice}
              </div>
            ) : null}

            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block text-xs font-bold text-[#5e6473]">
                Creator / Stage Name *
                <input
                  type="text"
                  required
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="e.g. Riya Verma · Bangalore Nights"
                  data-testid="creator-display-name"
                  className="mt-1 w-full rounded-xl border border-[#e4e6f0] px-3 py-2 text-sm text-[#111322]"
                />
              </label>
              <label className="block text-xs font-bold text-[#5e6473]">
                Contact Email (Optional)
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="creator@example.com"
                  className="mt-1 w-full rounded-xl border border-[#e4e6f0] px-3 py-2 text-sm text-[#111322]"
                />
              </label>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <label className="block text-xs font-bold text-[#5e6473]">
                Primary Platform
                <select
                  value={primaryPlatform}
                  onChange={(e) => setPrimaryPlatform(e.target.value as "INSTAGRAM" | "YOUTUBE" | "OTHER")}
                  className="mt-1 w-full rounded-xl border border-[#e4e6f0] bg-white px-3 py-2 text-sm text-[#111322]"
                >
                  <option value="INSTAGRAM">Instagram</option>
                  <option value="YOUTUBE">YouTube</option>
                  <option value="OTHER">Community / Newsletter / Other</option>
                </select>
              </label>
              <label className="block text-xs font-bold text-[#5e6473]">
                Follower / Subscriber Count
                <input
                  type="number"
                  min={0}
                  value={followerCount}
                  onChange={(e) => setFollowerCount(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-[#e4e6f0] px-3 py-2 text-sm text-[#111322]"
                />
              </label>
              <label className="block text-xs font-bold text-[#5e6473]">
                Average Reel / Video Views
                <input
                  type="number"
                  min={0}
                  value={avgViews}
                  onChange={(e) => setAvgViews(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-[#e4e6f0] px-3 py-2 text-sm text-[#111322]"
                />
              </label>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block text-xs font-bold text-[#5e6473]">
                Instagram Profile URL
                <input
                  type="url"
                  value={instagramUrl}
                  onChange={(e) => setInstagramUrl(e.target.value)}
                  placeholder="https://instagram.com/yourhandle"
                  className="mt-1 w-full rounded-xl border border-[#e4e6f0] px-3 py-2 text-sm text-[#111322]"
                />
              </label>
              <label className="block text-xs font-bold text-[#5e6473]">
                YouTube Channel URL
                <input
                  type="url"
                  value={youtubeUrl}
                  onChange={(e) => setYoutubeUrl(e.target.value)}
                  placeholder="https://youtube.com/@yourchannel"
                  className="mt-1 w-full rounded-xl border border-[#e4e6f0] px-3 py-2 text-sm text-[#111322]"
                />
              </label>
            </div>

            <label className="block text-xs font-bold text-[#5e6473]">
              Audience Niche &amp; Bio
              <textarea
                rows={3}
                value={bio}
                onChange={(e) => setBio(e.target.value)}
                placeholder="Tell organisers about your city community, audience demographics, and content format..."
                className="mt-1 w-full rounded-xl border border-[#e4e6f0] px-3 py-2 text-sm text-[#111322]"
              />
            </label>

            <div className="space-y-2 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-950">
              <p className="font-bold">Mandatory Affiliate Disclosure &amp; Platform Rules</p>
              <p>
                Approved nightlifez creators must clearly label promotional Reels, Stories, Shorts, and descriptions (e.g.{" "}
                <strong>&quot;Paid Partnership / Affiliate Link — Commission Earned&quot;</strong>) in compliance with ASCI / YouTube / Instagram paid-promotion guidelines. Cancelled or refunded tickets automatically reverse held affiliate commissions.
              </p>
              <label className="flex items-start gap-2 pt-1 font-semibold">
                <input
                  type="checkbox"
                  checked={termsAccepted}
                  onChange={(e) => setTermsAccepted(e.target.checked)}
                  data-testid="creator-terms-checkbox"
                  className="mt-0.5"
                />
                <span>
                  I accept the nightlifez Creator Affiliate Terms, refund commission clawback policy, and Instagram/YouTube paid-promotion disclosure rules.
                </span>
              </label>
            </div>

            <button
              type="submit"
              disabled={submitting || !verifiedUser || !termsAccepted}
              data-testid="submit-creator-application"
              className="w-full rounded-xl bg-[#5b3df5] py-3 text-sm font-extrabold text-white transition hover:bg-[#4b2fe0] disabled:opacity-50"
            >
              {submitting ? "Submitting Application..." : "Submit Creator Application"}
            </button>
          </form>
        )}
      </main>
    </div>
  );
}
