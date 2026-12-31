"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { SEED_CITIES } from "@nightlifez/shared";
import { AppHeader } from "@/components/AppHeader";

interface MemberCard {
  id: string;
  fullName: string;
  bio: string;
  preferredCitySlug: string;
  favoriteCategories: string[];
  followerCount: number;
  followingCount: number;
  circleCount: number;
  isFollowing: boolean;
  isFollower: boolean;
  isCircle: boolean;
  hostedCount: number;
  attendedCount: number;
  upcomingCount: number;
}

export default function CirclePage() {
  const [viewerId, setViewerId] = useState<string | null>(null);
  const [members, setMembers] = useState<MemberCard[]>([]);
  const [tab, setTab] = useState<"discover" | "circle" | "following" | "followers">("discover");
  const [bioDraft, setBioDraft] = useState("");
  const [bioNotice, setBioNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/circle", { cache: "no-store" });
      const json = await res.json();
      setViewerId(json.viewerId ?? null);
      const list = (json.members ?? []) as MemberCard[];
      setMembers(list);
      const me = list.find((m) => m.id === json.viewerId);
      if (me) setBioDraft(me.bio);
    } catch {
      setError("Could not load Circle right now.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function toggleFollow(targetUserId: string) {
    setError(null);
    const res = await fetch("/api/circle", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "follow", targetUserId })
    });
    if (res.status === 401) {
      setError("Sign in on Account (or pick a Preview Persona) to follow members.");
      return;
    }
    if (res.ok) await load();
  }

  async function saveBio(e: React.FormEvent) {
    e.preventDefault();
    setBioNotice(null);
    const res = await fetch("/api/circle", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "bio", bio: bioDraft })
    });
    if (res.ok) {
      setBioNotice("Bio updated.");
      await load();
    } else {
      setBioNotice("Could not save bio.");
    }
  }

  const visible = members.filter((m) => {
    if (m.id === viewerId) return false;
    if (tab === "circle") return m.isCircle;
    if (tab === "following") return m.isFollowing;
    if (tab === "followers") return m.isFollower;
    return true;
  });

  const me = members.find((m) => m.id === viewerId);

  return (
    <div className="min-h-screen bg-[#f6f7fb] pb-24">
      <AppHeader cities={SEED_CITIES} />
      <main className="mx-auto max-w-4xl space-y-6 px-3 py-6 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-extrabold text-[#111319] sm:text-3xl">Circle &amp; Community</h1>
            <p className="mt-1 text-sm text-[#5e6473]">
              Follow hosts and members — mutual follows automatically form your Circle.
            </p>
          </div>
          <div className="flex gap-2">
            <Link prefetch={false} href="/bookings" className="rounded-full border border-[#d5d8e6] bg-white px-4 py-2 text-xs font-bold text-[#111319]">
              My Passes
            </Link>
            <Link prefetch={false} href="/account" className="rounded-full bg-[#111319] px-4 py-2 text-xs font-bold text-white">
              Account
            </Link>
          </div>
        </div>

        {me ? (
          <section className="rounded-2xl border border-[#e4e6f0] bg-[#101018] p-5 text-white">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-lg font-extrabold">{me.fullName}</p>
                <p className="text-xs text-white/70 capitalize">{me.preferredCitySlug}</p>
                <div className="mt-2 flex flex-wrap gap-3 text-xs font-semibold">
                  <span>{me.circleCount} Circle</span>
                  <span>{me.followingCount} Following</span>
                  <span>{me.followerCount} Followers</span>
                  <span>{me.upcomingCount} Upcoming</span>
                </div>
              </div>
              <Link prefetch={false} href={`/u/${me.id}`} className="rounded-full border border-white/25 px-3.5 py-1.5 text-xs font-bold hover:bg-white/10">
                View Public Card →
              </Link>
            </div>
            <form onSubmit={saveBio} className="mt-4 flex flex-col gap-2 sm:flex-row">
              <input
                value={bioDraft}
                onChange={(e) => setBioDraft(e.target.value)}
                maxLength={240}
                placeholder="Add a short bio for your member card..."
                className="min-h-10 flex-1 rounded-xl border border-white/20 bg-white/10 px-3 text-xs text-white placeholder:text-white/50"
              />
              <button type="submit" className="min-h-10 rounded-xl bg-[#5b3df5] px-4 text-xs font-bold text-white">
                Save Bio
              </button>
            </form>
            {bioNotice ? <p className="mt-1.5 text-[11px] text-emerald-300">{bioNotice}</p> : null}
          </section>
        ) : null}

        <div className="flex gap-2 overflow-x-auto pb-1">
          {([
            ["discover", "Discover"],
            ["circle", "Your Circle"],
            ["following", "Following"],
            ["followers", "Followers"]
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className={`min-h-10 shrink-0 rounded-full border px-4 text-xs font-bold transition ${
                tab === key ? "border-[#5b3df5] bg-[#5b3df5] text-white" : "border-[#d5d8e6] bg-white text-[#111319]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {error ? (
          <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">
            {error}
          </p>
        ) : null}

        {loading ? (
          <div className="rounded-2xl bg-white p-8 text-center text-sm text-[#5e6473]">Loading members...</div>
        ) : visible.length === 0 ? (
          <div className="rounded-2xl border border-[#e4e6f0] bg-white p-8 text-center text-sm text-[#5e6473]">
            {tab === "circle"
              ? "No mutual Circle connections yet. Follow someone who follows you back!"
              : "No members in this list yet."}
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {visible.map((m) => (
              <div key={m.id} className="flex items-start justify-between gap-3 rounded-2xl border border-[#e4e6f0] bg-white p-4" data-testid="circle-member-card">
                <Link prefetch={false} href={`/u/${m.id}`} className="min-w-0 flex-1">
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#efeafe] text-sm font-extrabold text-[#5b3df5]">
                      {m.fullName.slice(0, 2).toUpperCase()}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-sm font-extrabold text-[#111319]">{m.fullName}</span>
                        {m.isCircle ? (
                          <span className="rounded-full bg-[#efeafe] px-2 py-0.5 text-[10px] font-bold text-[#5b3df5]">Circle</span>
                        ) : null}
                      </div>
                      <p className="text-[11px] capitalize text-[#5e6473]">
                        {m.preferredCitySlug} · {m.followerCount} followers
                      </p>
                    </div>
                  </div>
                  {m.bio ? <p className="mt-2 line-clamp-2 text-xs text-[#5e6473]">{m.bio}</p> : null}
                </Link>
                <button
                  type="button"
                  onClick={() => void toggleFollow(m.id)}
                  className={`min-h-9 shrink-0 rounded-full border px-3.5 text-xs font-bold transition ${
                    m.isFollowing
                      ? "border-[#5b3df5] bg-[#efeafe] text-[#5b3df5]"
                      : "border-[#111319] bg-[#111319] text-white"
                  }`}
                >
                  {m.isCircle ? "Circle ✓" : m.isFollowing ? "Following" : "Follow"}
                </button>
              </div>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}
