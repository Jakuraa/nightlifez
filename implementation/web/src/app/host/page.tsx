"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { DISCOVERY_CATEGORIES, SEED_CITIES, SEED_VENUES } from "@nightlifez/shared";
import { AppHeader } from "@/components/AppHeader";
import { getClientSession } from "@/lib/clientSession";

interface HostedEvent {
  id: string;
  slug: string;
  title: string;
  dateLabel: string;
  visibility?: string;
  lifecycleStatus?: string;
}

export default function HostHubPage() {
  const [events, setEvents] = useState<HostedEvent[]>([]);
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [orgId, setOrgId] = useState<string>("org-nightlifez-originals");
  const [title, setTitle] = useState("");
  const [category, setCategory] = useState("parties");
  const [citySlug, setCitySlug] = useState("bengaluru");
  const [venueSlug, setVenueSlug] = useState(SEED_VENUES[0]?.slug ?? "");
  const [startsAt, setStartsAt] = useState("2027-01-15T20:00");
  const [visibility, setVisibility] = useState<"PUBLIC" | "UNLISTED" | "INVITE_ONLY">("INVITE_ONLY");
  const [priceInr, setPriceInr] = useState("0");
  const [rsvpCapacity, setRsvpCapacity] = useState("50");
  const [summary, setSummary] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const me = await getClientSession();
    if (!me?.user) {
      setSignedIn(false);
      return;
    }
    setSignedIn(true);
    const assignments = Array.isArray(me.assignments) ? (me.assignments as { organizationId?: string }[]) : [];
    const orgAssignment = assignments.find((a) => a.organizationId);
    if (orgAssignment?.organizationId) setOrgId(orgAssignment.organizationId);

    const res = await fetch("/api/organiser/events", { cache: "no-store" });
    if (res.ok) {
      const json = await res.json();
      setEvents(json.events ?? []);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function publish(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    setError(null);
    try {
      const startIso = new Date(`${startsAt}:00+05:30`).toISOString();
      const endIso = new Date(new Date(startIso).getTime() + 4 * 3600 * 1000).toISOString();
      const parsedPrice = Math.max(0, Number(priceInr) || 0);
      const parsedCap = Math.max(1, Number(rsvpCapacity) || 50);

      const res = await fetch("/api/organiser/events", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          organizationId: orgId,
          title: title.trim(),
          category,
          citySlug,
          venueSlug,
          startsAt: startIso,
          endsAt: endIso,
          dateLabel: new Date(startIso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }),
          summary: summary.trim() || `Curated ${category} experience hosted on NIGHTLIFEZ.`,
          visibility,
          approvalRequired: visibility === "INVITE_ONLY",
          rsvpEnabled: parsedPrice === 0,
          rsvpCapacity: parsedCap,
          rsvpMaxGuests: 2,
          lifecycleStatus: "PUBLISHED",
          tiers: [
            {
              sectionId: "sec-ga",
              name: parsedPrice === 0 ? "Free Guest List" : "General Entry",
              description: parsedPrice === 0 ? "RSVP access + Event Room" : "Full entry + Event Room",
              priceInr: parsedPrice,
              totalQuota: parsedCap,
              maxPerOrder: 4
            }
          ]
        })
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json?.error ?? "Sign in with an Organiser role (or Preview Organiser persona) to publish.");
        return;
      }
      setTitle("");
      setSummary("");
      setNotice(`Published "${json.event?.title ?? "event"}"!`);
      await load();
    } catch {
      setError("Could not publish right now.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#f6f7fb] pb-24">
      <AppHeader cities={SEED_CITIES} />
      <main className="mx-auto max-w-4xl space-y-6 px-3 py-6 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-extrabold text-[#111319] sm:text-3xl">Host Hub</h1>
            <p className="mt-1 text-sm text-[#5e6473]">
              Create an experience in 60 seconds, manage approvals, run door check-ins.
            </p>
          </div>
          <div className="flex gap-2">
            <Link prefetch={false} href="/staff" className="rounded-full border border-[#d5d8e6] bg-white px-4 py-2 text-xs font-bold text-[#111319]">
              QR Door Scanner
            </Link>
            <Link prefetch={false} href="/organiser" className="rounded-full bg-[#111319] px-4 py-2 text-xs font-bold text-white">
              Full Organiser OS →
            </Link>
          </div>
        </div>

        <form onSubmit={publish} className="space-y-4 rounded-3xl border border-[#e4e6f0] bg-white p-5 sm:p-6" data-testid="host-quick-create">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-extrabold text-[#111319]">Quick Create Experience</h2>
            <span className="rounded-full bg-[#efeafe] px-2.5 py-0.5 text-[10px] font-bold text-[#5b3df5]">~60s</span>
          </div>

          {notice ? <p className="rounded-xl bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800">{notice}</p> : null}
          {error ? <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-xs font-bold text-red-700">{error}</p> : null}

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-xs font-bold text-[#5e6473] sm:col-span-2">
              Experience Title
              <input
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Rooftop Vinyl & Cocktails — Indiranagar"
                className="mt-1 min-h-11 w-full rounded-xl border border-[#d5d8e6] px-3 text-sm text-[#111319]"
              />
            </label>
            <label className="block text-xs font-bold text-[#5e6473]">
              Category
              <select value={category} onChange={(e) => setCategory(e.target.value)} className="mt-1 min-h-11 w-full rounded-xl border border-[#d5d8e6] bg-white px-3 text-sm text-[#111319]">
                {DISCOVERY_CATEGORIES.map((c) => (
                  <option key={c.key} value={c.key}>{c.label}</option>
                ))}
              </select>
            </label>
            <label className="block text-xs font-bold text-[#5e6473]">
              Visibility &amp; Privacy
              <select value={visibility} onChange={(e) => setVisibility(e.target.value as "PUBLIC" | "UNLISTED" | "INVITE_ONLY")} className="mt-1 min-h-11 w-full rounded-xl border border-[#d5d8e6] bg-white px-3 text-sm text-[#111319]">
                <option value="INVITE_ONLY">Invite-Only (address hidden until confirmed)</option>
                <option value="PUBLIC">Public (open discovery)</option>
                <option value="UNLISTED">Unlisted (link only)</option>
              </select>
            </label>
            <label className="block text-xs font-bold text-[#5e6473]">
              City
              <select value={citySlug} onChange={(e) => setCitySlug(e.target.value)} className="mt-1 min-h-11 w-full rounded-xl border border-[#d5d8e6] bg-white px-3 text-sm text-[#111319]">
                {SEED_CITIES.map((c) => (
                  <option key={c.slug} value={c.slug}>{c.name}</option>
                ))}
              </select>
            </label>
            <label className="block text-xs font-bold text-[#5e6473]">
              Venue
              <select value={venueSlug} onChange={(e) => setVenueSlug(e.target.value)} className="mt-1 min-h-11 w-full rounded-xl border border-[#d5d8e6] bg-white px-3 text-sm text-[#111319]">
                {SEED_VENUES.map((v) => (
                  <option key={v.slug} value={v.slug}>{v.name}</option>
                ))}
              </select>
            </label>
            <label className="block text-xs font-bold text-[#5e6473]">
              Start Date &amp; Time (IST)
              <input type="datetime-local" value={startsAt} onChange={(e) => setStartsAt(e.target.value)} className="mt-1 min-h-11 w-full rounded-xl border border-[#d5d8e6] px-3 text-sm text-[#111319]" />
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label className="block text-xs font-bold text-[#5e6473]">
                Price (₹, 0 = Free)
                <input type="number" min={0} value={priceInr} onChange={(e) => setPriceInr(e.target.value)} className="mt-1 min-h-11 w-full rounded-xl border border-[#d5d8e6] px-3 text-sm text-[#111319]" />
              </label>
              <label className="block text-xs font-bold text-[#5e6473]">
                Capacity
                <input type="number" min={1} value={rsvpCapacity} onChange={(e) => setRsvpCapacity(e.target.value)} className="mt-1 min-h-11 w-full rounded-xl border border-[#d5d8e6] px-3 text-sm text-[#111319]" />
              </label>
            </div>
            <label className="block text-xs font-bold text-[#5e6473] sm:col-span-2">
              Short Description
              <textarea rows={2} value={summary} onChange={(e) => setSummary(e.target.value)} placeholder="Dress code, vibe, what to expect..." className="mt-1 w-full rounded-xl border border-[#d5d8e6] p-3 text-sm text-[#111319]" />
            </label>
          </div>

          <button
            type="submit"
            disabled={busy || signedIn === false}
            className="min-h-12 w-full rounded-2xl bg-[#5b3df5] text-sm font-bold text-white transition hover:bg-[#4328d6] disabled:opacity-50"
          >
            {busy ? "Publishing..." : signedIn === false ? "Sign in as Organiser to Publish" : "Publish Experience"}
          </button>
        </form>

        <section className="space-y-3">
          <h2 className="text-base font-extrabold text-[#111319]">Your Managed Experiences ({events.length})</h2>
          {events.length === 0 ? (
            <p className="rounded-2xl border border-[#e4e6f0] bg-white p-6 text-center text-xs text-[#5e6473]">
              Sign in with an Organiser persona in the preview bar above to view and manage events.
            </p>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {events.map((evt) => (
                <div key={evt.id} className="space-y-2 rounded-2xl border border-[#e4e6f0] bg-white p-4">
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="text-sm font-extrabold text-[#111319]">{evt.title}</h3>
                    <span className="shrink-0 rounded-full bg-[#f3f4f8] px-2 py-0.5 text-[10px] font-bold text-[#5e6473]">
                      {evt.visibility ?? "PUBLIC"}
                    </span>
                  </div>
                  <p className="text-xs text-[#5e6473]">{evt.dateLabel}</p>
                  <div className="flex flex-wrap gap-2 pt-1 text-[11px] font-bold">
                    <Link href={`/events/${evt.slug}`} className="rounded-full border border-[#d5d8e6] px-3 py-1">Public Page</Link>
                    <Link prefetch={false} href={`/events/${evt.slug}/room`} className="rounded-full bg-[#efeafe] px-3 py-1 text-[#5b3df5]">Room &amp; Polls</Link>
                    <Link prefetch={false} href={`/organiser/guest-list/${evt.id}`} className="rounded-full border border-[#d5d8e6] px-3 py-1">Guest List</Link>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
