"use client";

import { useCallback, useEffect, useState } from "react";
import {
  formatInr,
  type AttendeeCrmProfile,
  type AttendeeSegmentKey,
  type Organization
} from "@nightlifez/shared";

const SEGMENTS: { key: "" | AttendeeSegmentKey; label: string }[] = [
  { key: "", label: "All Attendees" },
  { key: "FIRST_TIME", label: "First-Time" },
  { key: "REPEAT", label: "Repeat Buyers" },
  { key: "VIP", label: "VIP Tier" },
  { key: "HIGH_VALUE", label: "High Value" },
  { key: "INACTIVE", label: "Inactive (60d+)" },
  { key: "UPCOMING", label: "Upcoming" }
];

export function AttendeeCrmPanel({
  org,
  eventId
}: {
  org: Organization;
  eventId?: string;
}) {
  const [profiles, setProfiles] = useState<AttendeeCrmProfile[]>([]);
  const [segmentCounts, setSegmentCounts] = useState<Record<string, number>>({});
  const [selectedSegment, setSelectedSegment] = useState<"" | AttendeeSegmentKey>("");
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    const qs = new URLSearchParams({ organizationId: org.id });
    if (eventId) qs.set("eventId", eventId);
    if (selectedSegment) qs.set("segment", selectedSegment);
    const res = await fetch(`/api/organiser/crm?${qs.toString()}`);
    if (!res.ok) {
      const json = await res.json().catch(() => null);
      setError(json?.error ?? "CRM visibility restricted for current role.");
      return;
    }
    const data = await res.json();
    setProfiles(data.profiles ?? []);
    setSegmentCounts(data.segmentCounts ?? {});
  }, [org.id, eventId, selectedSegment]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <section className="space-y-4">
      <div className="rounded-2xl border border-[#e4e6f0] bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-extrabold text-[#111319]">Unified Attendee CRM &amp; Segmentation</h2>
            <p className="mt-1 text-xs text-[#5e6473]">
              DPDP-aligned data minimization: emails &amp; phones remain masked in UI views; unmasked CSV export is permission-gated (`org:crm:export`).
            </p>
          </div>
          <a
            href={`/api/organiser/crm?organizationId=${encodeURIComponent(org.id)}${eventId ? `&eventId=${encodeURIComponent(eventId)}` : ""}&exportCsv=1`}
            className="rounded-xl border border-[#e4e6f0] bg-white px-3.5 py-2 text-xs font-bold text-[#111319]"
          >
            Authorized CRM CSV Export
          </a>
        </div>

        <div className="mt-3 flex flex-wrap gap-2">
          {SEGMENTS.map((seg) => (
            <button
              key={seg.key || "all"}
              type="button"
              onClick={() => setSelectedSegment(seg.key)}
              className={`rounded-full px-3 py-1 text-xs font-bold ${
                selectedSegment === seg.key
                  ? "bg-[#5b3df5] text-white"
                  : "border border-[#e4e6f0] bg-[#f6f7fb] text-[#5e6473]"
              }`}
            >
              {seg.label} {seg.key ? `(${segmentCounts[seg.key] ?? 0})` : `(${profiles.length})`}
            </button>
          ))}
        </div>
      </div>

      {error ? (
        <div className="rounded-2xl border border-[#dc2626] bg-white p-5 text-xs font-bold text-[#dc2626]">{error}</div>
      ) : (
        <div className="rounded-2xl border border-[#e4e6f0] bg-white p-5">
          {profiles.length === 0 ? (
            <p className="text-xs text-[#5e6473]">No attendee profiles match the selected segment.</p>
          ) : (
            <div className="space-y-2 text-xs">
              {profiles.slice(0, 40).map((p) => (
                <div key={p.profileKey} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#f6f7fb] p-3">
                  <div>
                    <div className="font-extrabold text-[#111319]">
                      {p.fullName} · <span className="font-normal text-[#5e6473]">{p.maskedEmail}</span>
                      {p.maskedPhone ? <span className="ml-2 text-[#5e6473]">{p.maskedPhone}</span> : null}
                    </div>
                    <div className="mt-0.5 text-[#5e6473]">
                      Last event: {p.lastEventTitle ?? "—"} · Categories: {p.preferredCategories.join(", ")}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-[#111319]">{p.paidBookings} orders · {p.attendedTickets}/{p.totalTickets} attended</span>
                    <span className="font-bold text-[#5b3df5]">LTV {formatInr(p.lifetimeSpendInr)}</span>
                    <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-bold text-[#5e6473]">
                      Mktg: {p.marketingConsent}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
