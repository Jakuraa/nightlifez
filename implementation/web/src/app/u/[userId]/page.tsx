import Link from "next/link";
import { notFound } from "next/navigation";
import { SEED_CITIES } from "@nightlifez/shared";
import { AppHeader } from "@/components/AppHeader";
import { getSocialMemberProfile } from "@/lib/socialStore";

export const dynamic = "force-dynamic";

export default async function MemberProfilePage({
  params
}: {
  params: Promise<{ userId: string }>;
}) {
  const { userId } = await params;
  const profile = await getSocialMemberProfile(decodeURIComponent(userId), null);
  if (!profile) notFound();

  return (
    <div className="min-h-screen bg-[#f6f7fb] pb-24">
      <AppHeader cities={SEED_CITIES} />
      <main className="mx-auto max-w-2xl space-y-5 px-3 py-6 sm:px-6">
        <Link prefetch={false} href="/circle" className="text-xs font-bold text-[#5b3df5] hover:underline">
          ← Back to Circle
        </Link>

        <section className="overflow-hidden rounded-3xl border border-[#e4e6f0] bg-[#101018] p-6 text-white shadow-xl">
          <div className="flex flex-wrap items-center gap-4">
            <div className="flex h-16 w-16 items-center justify-center rounded-full bg-[#5b3df5] text-xl font-extrabold">
              {profile.fullName.slice(0, 2).toUpperCase()}
            </div>
            <div>
              <h1 className="text-2xl font-extrabold">{profile.fullName}</h1>
              <p className="text-xs capitalize text-white/70">{profile.preferredCitySlug}</p>
            </div>
          </div>
          {profile.bio ? (
            <p className="mt-4 text-sm leading-relaxed text-white/90">{profile.bio}</p>
          ) : (
            <p className="mt-4 text-xs text-white/55">NIGHTLIFEZ member</p>
          )}
          <div className="mt-5 grid grid-cols-3 gap-2 rounded-2xl bg-white/10 p-3 text-center">
            <div>
              <div className="text-lg font-extrabold">{profile.circleCount}</div>
              <div className="text-[10px] uppercase tracking-wide text-white/70">Circle</div>
            </div>
            <div>
              <div className="text-lg font-extrabold">{profile.followerCount}</div>
              <div className="text-[10px] uppercase tracking-wide text-white/70">Followers</div>
            </div>
            <div>
              <div className="text-lg font-extrabold">{profile.upcomingCount + profile.attendedCount}</div>
              <div className="text-[10px] uppercase tracking-wide text-white/70">Experiences</div>
            </div>
          </div>
          {profile.favoriteCategories.length > 0 ? (
            <div className="mt-4 flex flex-wrap gap-1.5">
              {profile.favoriteCategories.map((c) => (
                <span key={c} className="rounded-full bg-white/15 px-3 py-1 text-[11px] font-bold capitalize">
                  {c}
                </span>
              ))}
            </div>
          ) : null}
        </section>
      </main>
    </div>
  );
}
