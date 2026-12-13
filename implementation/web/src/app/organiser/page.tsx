"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  formatInr,
  SEED_CITIES,
  type BookingRecord,
  type City,
  type LedgerEntry,
  type Organization,
  type OrganizationFinanceSummary,
  type PulseEvent,
  type RefundRequest,
  type SettlementBatch,
  type StaffInvitation,
  type Venue
} from "@nightlifez/shared";
import { PartnerHeader } from "@/components/PartnerHeader";
import {
  OrganiserMembershipsPanel,
  OrganiserTripsPanel
} from "@/components/OrganiserCommunityPanels";
import {
  OrganiserApprovalsPanel,
  OrganiserGuestListPanel,
  OrganiserQuestionBuilder,
  OrganiserStorefrontPanel
} from "@/components/OrganiserMilestonePanel";
import { OrganiserPaymentsPanel } from "@/components/OrganiserPaymentsPanel";
import { OrganiserPaymentInbox } from "@/components/OrganiserPaymentInbox";
import { AnalyticsReportsPanel } from "@/components/organizer-os/AnalyticsReportsPanel";
import { AttendeeCrmPanel } from "@/components/organizer-os/AttendeeCrmPanel";
import { CustomerWorkspacePanel } from "@/components/organizer-os/CustomerWorkspacePanel";
import { CampaignStudioPanel } from "@/components/organizer-os/CampaignStudioPanel";
import { CommandCentrePanel } from "@/components/organizer-os/CommandCentrePanel";
import { PromotersGrowthPanel } from "@/components/organizer-os/PromotersGrowthPanel";
import { CreatorsPanel } from "@/components/organizer-os/CreatorsPanel";
import { WhatsAppCommsPanel } from "@/components/organizer-os/WhatsAppCommsPanel";
import type { OrganizerCommandCenterReport } from "@/lib/organizerAnalyticsService";

interface OrganiserOverview {
  organizations: Organization[];
  events: PulseEvent[];
  venues: Venue[];
  cities: City[];
  bookings: BookingRecord[];
  refunds: RefundRequest[];
  invitations: StaffInvitation[];
  ledger: LedgerEntry[];
  settlements: SettlementBatch[];
  financeSummaries?: OrganizationFinanceSummary[];
}

type OsSection =
  | "command-centre"
  | "events"
  | "ticket-ops"
  | "creators"
  | "promoters"
  | "campaigns"
  | "customers"
  | "crm"
  | "comms"
  | "analytics"
  | "finance"
  | "team"
  | "settings";

type QuickSubView = "payments" | "approvals" | "guests" | "orders" | "storefront" | "trips" | "memberships";

const OS_SECTIONS: { id: OsSection; label: string }[] = [
  { id: "command-centre", label: "command centre" },
  { id: "events", label: "events" },
  { id: "ticket-ops", label: "ticket operations" },
  { id: "creators", label: "creators" },
  { id: "promoters", label: "creator partners (advanced)" },
  { id: "campaigns", label: "campaign studio" },
  { id: "customers", label: "customers" },
  { id: "crm", label: "attendee crm" },
  { id: "comms", label: "whatsapp & comms" },
  { id: "analytics", label: "analytics & reports" },
  { id: "finance", label: "finance & settlements" },
  { id: "team", label: "team & permissions" },
  { id: "settings", label: "organization settings" }
];

export default function OrganiserPortalPage() {
  const [data, setData] = useState<OrganiserOverview | null>(null);
  const [report, setReport] = useState<OrganizerCommandCenterReport | null>(null);
  const [reportLoading, setReportLoading] = useState(false);
  const [reportError, setReportError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const [section, setSection] = useState<OsSection>("command-centre");
  const [ticketSubTab, setTicketSubTab] = useState<"payments" | "approvals" | "guests" | "orders">("payments");
  const [eventsSubTab, setEventsSubTab] = useState<"events" | "trips" | "memberships">("events");
  const [selectedOrgId, setSelectedOrgId] = useState<string>("");
  const [selectedEventId, setSelectedEventId] = useState<string>("");
  const [dateFrom, setDateFrom] = useState<string>("");
  const [dateTo, setDateTo] = useState<string>("");
  const [notice, setNotice] = useState<string | null>(null);

  // Event form state
  const [evtApprovalRequired, setEvtApprovalRequired] = useState(false);
  const [evtRsvpEnabled, setEvtRsvpEnabled] = useState(false);
  const [evtRsvpCapacity, setEvtRsvpCapacity] = useState("");
  const [evtRsvpMaxGuests, setEvtRsvpMaxGuests] = useState("2");
  const [evtVisibility, setEvtVisibility] = useState<"PUBLIC" | "UNLISTED" | "INVITE_ONLY">("PUBLIC");
  const [dupTargetId, setDupTargetId] = useState<string | null>(null);
  const [dupDateLabel, setDupDateLabel] = useState("Sat, 16 Jan · 7:00 PM");
  const [questionEventId, setQuestionEventId] = useState<string | null>(null);
  const [editingEventId, setEditingEventId] = useState<string | null>(null);
  const [evtTitle, setEvtTitle] = useState("");
  const [evtCategory, setEvtCategory] = useState("concerts");
  const [evtCity, setEvtCity] = useState("bengaluru");
  const [evtVenue, setEvtVenue] = useState("skyline-amphitheatre-bengaluru");
  const [evtStartsAt, setEvtStartsAt] = useState("2026-12-26T19:00");
  const [evtEndsAt, setEvtEndsAt] = useState("2026-12-26T23:00");
  const [evtPublishAt, setEvtPublishAt] = useState("");
  const [evtDateLabel, setEvtDateLabel] = useState("Sat, 26 Dec · 7:00 PM");
  const [evtSummary, setEvtSummary] = useState("");
  const [evtGoalTickets, setEvtGoalTickets] = useState("");
  const [evtGoalRevenue, setEvtGoalRevenue] = useState("");
  const [evtMaxCapacity, setEvtMaxCapacity] = useState("");
  const [tiersDraft, setTiersDraft] = useState<
    { id?: string; name: string; priceInr: string; totalQuota: string; maxPerOrder: string }[]
  >([{ name: "General Admission", priceInr: "999", totalQuota: "200", maxPerOrder: "6" }]);

  // Registration form state
  const [regName, setRegName] = useState("");
  const [regLegalName, setRegLegalName] = useState("");
  const [regEmail, setRegEmail] = useState("");
  const [regCity, setRegCity] = useState("bengaluru");
  const [regMsg, setRegMsg] = useState<string | null>(null);

  // Invite Staff / Partner state
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState("checkin_staff");
  const [inviteEventId, setInviteEventId] = useState("");

  const activeOrg = useMemo(
    () => (data?.organizations.find((o) => o.id === selectedOrgId) ?? data?.organizations[0]) ?? null,
    [data, selectedOrgId]
  );

  const loadAnalytics = useCallback(async (orgId: string, eventId: string, from: string, to: string) => {
    if (!orgId) return;
    setReportLoading(true);
    setReportError(null);
    try {
      const qs = new URLSearchParams({ organizationId: orgId });
      if (eventId) qs.set("eventId", eventId);
      if (from) qs.set("from", from);
      if (to) qs.set("to", to);
      const res = await fetch(`/api/organiser/analytics?${qs.toString()}`);
      if (res.ok) {
        setReport(await res.json());
      } else {
        const j = await res.json().catch(() => null);
        setReportError(j?.error ?? "Analytics restricted");
      }
    } finally {
      setReportLoading(false);
    }
  }, []);

  const loadOverview = useCallback(async () => {
    if (!data) setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/organiser/overview");
      const json = await res.json();
      if (!res.ok) {
        setError(json?.error ?? "Access denied");
        setData(null);
        return;
      }
      setData(json);
      const urlOrg =
        typeof window !== "undefined"
          ? new URLSearchParams(window.location.search).get("org")
          : null;
      const validUrlOrg =
        urlOrg && json.organizations?.some((o: Organization) => o.id === urlOrg) ? urlOrg : null;
      const chosenOrgId = selectedOrgId || validUrlOrg || json.organizations?.[0]?.id || "";
      if (chosenOrgId && chosenOrgId !== selectedOrgId) {
        setSelectedOrgId(chosenOrgId);
      }
      const orgEvts = (json.events as PulseEvent[]).filter((e) => e.organizationId === chosenOrgId);
      if (orgEvts[0] && !inviteEventId) {
        setInviteEventId(orgEvts[0].id);
      }
      if (chosenOrgId) {
        void loadAnalytics(chosenOrgId, selectedEventId, dateFrom, dateTo);
      }
    } finally {
      setLoading(false);
    }
  }, [data, selectedOrgId, selectedEventId, dateFrom, dateTo, inviteEventId, loadAnalytics]);

  useEffect(() => {
    void loadOverview();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Deep link: /organiser?org=<id>&section=<tab> (only known tab ids are honoured).
  useEffect(() => {
    const wanted = new URLSearchParams(window.location.search).get("section");
    const match = OS_SECTIONS.find((s) => s.id === wanted);
    if (match) setSection(match.id);
  }, []);

  useEffect(() => {
    if (activeOrg?.id) {
      void loadAnalytics(activeOrg.id, selectedEventId, dateFrom, dateTo);
    }
  }, [activeOrg?.id, selectedEventId, dateFrom, dateTo, loadAnalytics]);

  // Scoped collections for activeOrg & optional selectedEventId
  const orgEvents = useMemo(
    () => (data?.events ?? []).filter((e) => !activeOrg || e.organizationId === activeOrg.id),
    [data?.events, activeOrg]
  );
  const orgBookings = useMemo(
    () =>
      (data?.bookings ?? []).filter(
        (b) => (!activeOrg || b.organizationId === activeOrg.id) && (!selectedEventId || b.eventId === selectedEventId)
      ),
    [data?.bookings, activeOrg, selectedEventId]
  );
  const orgRefunds = useMemo(
    () => (data?.refunds ?? []).filter((r) => !activeOrg || r.organizationId === activeOrg.id),
    [data?.refunds, activeOrg]
  );
  const orgInvites = useMemo(
    () => (data?.invitations ?? []).filter((i) => !activeOrg || i.organizationId === activeOrg.id),
    [data?.invitations, activeOrg]
  );
  const orgLedger = useMemo(
    () => (data?.ledger ?? []).filter((l) => !activeOrg || l.organizationId === activeOrg.id),
    [data?.ledger, activeOrg]
  );
  const orgSettlements = useMemo(
    () => (data?.settlements ?? []).filter((s) => !activeOrg || s.organizationId === activeOrg.id),
    [data?.settlements, activeOrg]
  );

  function openQuickShortcut(target: QuickSubView) {
    if (target === "storefront") {
      setSection("settings");
    } else if (target === "trips" || target === "memberships") {
      setSection("events");
      setEventsSubTab(target);
    } else {
      setSection("ticket-ops");
      setTicketSubTab(target);
    }
  }

  function startEditEvent(evt: PulseEvent) {
    setEditingEventId(evt.id);
    setEvtTitle(evt.title);
    setEvtCategory(evt.category);
    setEvtCity(evt.citySlug);
    setEvtVenue(evt.venueSlug);
    setEvtStartsAt(evt.startsAt.slice(0, 16));
    setEvtEndsAt(evt.endsAt.slice(0, 16));
    setEvtPublishAt(evt.publishAt ? evt.publishAt.slice(0, 16) : "");
    setEvtDateLabel(evt.dateLabel);
    setEvtSummary(evt.summary);
    setEvtVisibility(evt.visibility ?? "PUBLIC");
    setEvtApprovalRequired(Boolean(evt.approvalRequired));
    setEvtRsvpEnabled(Boolean(evt.rsvpEnabled));
    setEvtRsvpCapacity(evt.rsvpCapacity ? String(evt.rsvpCapacity) : "");
    setEvtRsvpMaxGuests(evt.rsvpMaxGuests ? String(evt.rsvpMaxGuests) : "2");
    setEvtGoalTickets(evt.goalTickets ? String(evt.goalTickets) : "");
    setEvtGoalRevenue(evt.goalRevenueInr ? String(evt.goalRevenueInr) : "");
    setEvtMaxCapacity(evt.maxCapacity ? String(evt.maxCapacity) : "");
    setTiersDraft(
      evt.tiers.map((t) => ({
        id: t.id,
        name: t.name,
        priceInr: String(t.priceInr),
        totalQuota: String(t.totalQuota),
        maxPerOrder: String(t.maxPerOrder)
      }))
    );
  }

  function resetEventForm() {
    setEditingEventId(null);
    setEvtTitle("");
    setEvtSummary("");
    setEvtPublishAt("");
    setEvtGoalTickets("");
    setEvtGoalRevenue("");
    setEvtMaxCapacity("");
    setEvtRsvpEnabled(false);
    setEvtRsvpCapacity("");
    setEvtRsvpMaxGuests("2");
    setTiersDraft([{ name: "General Admission", priceInr: "999", totalQuota: "200", maxPerOrder: "6" }]);
  }

  async function handleRegisterOrganiser(e: React.FormEvent) {
    e.preventDefault();
    setRegMsg(null);
    const res = await fetch("/api/organiser/organizations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: regName,
        legalName: regLegalName,
        contactEmail: regEmail,
        citySlug: regCity
      })
    });
    const json = await res.json();
    if (!res.ok) {
      setRegMsg(json?.error ?? "Could not register organiser brand.");
      return;
    }
    setRegMsg(`Registered "${json.organization.name}". Reloading console...`);
    await loadOverview();
  }

  async function saveEventWithStatus(lifecycleStatus: "DRAFT" | "PENDING_APPROVAL" | "PUBLISHED") {
    setNotice(null);
    const orgId = activeOrg?.id;
    const venueObj = data?.venues.find((v) => v.slug === evtVenue);
    const sectionId = venueObj?.sections[0]?.id ?? "sec-ga";
    const res = await fetch("/api/organiser/events", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...(editingEventId ? { id: editingEventId } : {}),
        organizationId: orgId,
        title: evtTitle,
        category: evtCategory,
        citySlug: evtCity,
        venueSlug: evtVenue,
        startsAt: evtStartsAt.length === 16 ? `${evtStartsAt}:00+05:30` : evtStartsAt,
        endsAt: evtEndsAt.length === 16 ? `${evtEndsAt}:00+05:30` : evtEndsAt,
        publishAt: evtPublishAt ? `${evtPublishAt}:00+05:30` : null,
        dateLabel: evtDateLabel,
        summary: evtSummary,
        lifecycleStatus,
        visibility: evtVisibility,
        approvalRequired: evtApprovalRequired,
        rsvpEnabled: evtRsvpEnabled,
        rsvpCapacity: evtRsvpCapacity ? Number(evtRsvpCapacity) : null,
        rsvpMaxGuests: Number(evtRsvpMaxGuests) || 2,
        goalTickets: evtGoalTickets ? Number(evtGoalTickets) : null,
        goalRevenueInr: evtGoalRevenue ? Number(evtGoalRevenue) : null,
        maxCapacity: evtMaxCapacity ? Number(evtMaxCapacity) : null,
        activePhase: "GENERAL_SALE",
        tiers: tiersDraft.map((t) => ({
          ...(t.id ? { id: t.id } : {}),
          sectionId,
          name: t.name,
          description: "Standard access tier",
          priceInr: Number(t.priceInr),
          totalQuota: Number(t.totalQuota),
          maxPerOrder: Number(t.maxPerOrder) || 6
        }))
      })
    });
    const json = await res.json();
    if (!res.ok) {
      setNotice(json?.error ?? "Failed to save event");
      return;
    }
    const wasEditing = Boolean(editingEventId);
    resetEventForm();
    setNotice(
      `Event "${json.event.title}" ${
        lifecycleStatus === "DRAFT"
          ? "saved as draft"
          : lifecycleStatus === "PENDING_APPROVAL"
          ? "submitted for approval"
          : wasEditing
          ? "updated"
          : "published"
      }.`
    );
    await loadOverview();
  }

  async function handleCreateEvent(e: React.FormEvent) {
    e.preventDefault();
    await saveEventWithStatus("PUBLISHED");
  }

  async function handleLifecycleToggle(evt: PulseEvent, nextStatus: "PUBLISHED" | "PAUSED" | "CANCELLED") {
    const res = await fetch("/api/organiser/events", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: evt.id,
        organizationId: evt.organizationId,
        title: evt.title,
        category: evt.category,
        citySlug: evt.citySlug,
        venueSlug: evt.venueSlug,
        startsAt: evt.startsAt,
        endsAt: evt.endsAt,
        dateLabel: evt.dateLabel,
        summary: evt.summary,
        lifecycleStatus: nextStatus,
        tiers: evt.tiers
      })
    });
    if (res.ok) {
      setNotice(`Updated "${evt.title}" to ${nextStatus}.`);
      await loadOverview();
    }
  }

  async function handleDuplicateEvent(sourceEventId: string) {
    setNotice(null);
    const res = await fetch(`/api/organiser/events/${encodeURIComponent(sourceEventId)}/duplicate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        startsAt: "2027-01-16T19:00:00+05:30",
        endsAt: "2027-01-16T23:00:00+05:30",
        dateLabel: dupDateLabel
      })
    });
    const json = await res.json();
    if (!res.ok) {
      setNotice(json?.error ?? "Could not duplicate event");
      return;
    }
    setDupTargetId(null);
    setNotice(`Duplicated as DRAFT: "${json.event.title}". Review and publish when ready.`);
    await loadOverview();
  }

  async function handleInviteStaff(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/organiser/staff", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: inviteEmail,
        role: inviteRole,
        organizationId: activeOrg?.id,
        eventId: inviteEventId || null
      })
    });
    const json = await res.json();
    if (!res.ok) {
      setNotice(json?.error ?? "Failed to invite staff");
      return;
    }
    setInviteEmail("");
    setNotice(`Invitation sent (${json.invitation.status}).`);
    await loadOverview();
  }

  async function handleRefundDecision(refundId: string, status: "APPROVED" | "REJECTED" | "PROCESSED") {
    const res = await fetch(`/api/refunds/${encodeURIComponent(refundId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status, resolutionNote: `Reviewed by organiser (${status})` })
    });
    if (res.ok) {
      setNotice(`Refund ${refundId} marked ${status}.`);
      await loadOverview();
    }
  }

  function downloadCsvReport() {
    if (!data) return;
    const rows = [
      ["Reference", "Event", "Attendee", "Status", "PaymentChannel", "ReferralCode", "Subtotal", "Discount", "Total"],
      ...orgBookings.map((b) => [
        b.referenceCode,
        `"${b.eventTitle.replace(/"/g, '""')}"`,
        b.attendeeEmail,
        b.status,
        b.paymentChannel ?? "DEMO_SANDBOX",
        b.referralCode ?? "",
        String(b.subtotalInr),
        String(b.discountInr),
        String(b.totalInr)
      ])
    ];
    const blob = new Blob([rows.map((r) => r.join(",")).join("\n")], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `nightlifez-${activeOrg?.slug ?? "organiser"}-bookings.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="min-h-screen pb-14">
      <PartnerHeader surfaceLabel="Organizer OS" />
      <main className="mx-auto max-w-7xl space-y-5 px-3 py-6 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <span className="inline-block rounded-full bg-[#efeafe] px-3 py-1 text-[11px] font-bold text-[#5b3df5]">
              nightlifez Organizer OS · Organiser Operations Console
            </span>
            <h1 className="mt-1 text-2xl font-extrabold text-[#111319]">
              Events, Growth Engine, CRM &amp; Settlements
            </h1>
          </div>
          {data && activeOrg ? (
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={activeOrg.id}
                onChange={(e) => {
                  setSelectedOrgId(e.target.value);
                  setSelectedEventId("");
                }}
                aria-label="Select organization"
                className="rounded-xl border border-[#e4e6f0] bg-white px-3 py-2 text-xs font-bold"
              >
                {data.organizations.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name} ({o.approvalStatus})
                  </option>
                ))}
              </select>
              <select
                value={selectedEventId}
                onChange={(e) => setSelectedEventId(e.target.value)}
                aria-label="Filter by event"
                className="rounded-xl border border-[#e4e6f0] bg-white px-3 py-2 text-xs font-bold"
              >
                <option value="">All Org Events</option>
                {orgEvents.map((ev) => (
                  <option key={ev.id} value={ev.id}>{ev.title}</option>
                ))}
              </select>
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
                aria-label="From date"
                className="rounded-xl border border-[#e4e6f0] bg-white px-2.5 py-2 text-xs"
              />
              <input
                type="date"
                value={dateTo}
                onChange={(e) => setDateTo(e.target.value)}
                aria-label="To date"
                className="rounded-xl border border-[#e4e6f0] bg-white px-2.5 py-2 text-xs"
              />
              <button
                type="button"
                onClick={downloadCsvReport}
                className="rounded-xl border border-[#e4e6f0] bg-white px-3.5 py-2 text-xs font-bold text-[#111319]"
              >
                Export CSV
              </button>
            </div>
          ) : null}
        </div>

        {loading ? (
          <div className="rounded-2xl border border-[#e4e6f0] bg-white p-8 text-sm text-[#5e6473]">
            Loading Organizer OS workspace...
          </div>
        ) : error ? (
          <div className="grid gap-6 md:grid-cols-2">
            <div className="rounded-3xl border border-[#dc2626] bg-white p-6">
              <h2 className="text-base font-extrabold text-[#dc2626]">Protected Organiser Portal</h2>
              <p className="mt-1 text-sm text-[#5e6473]">{error}</p>
              <Link prefetch={false}
                href="/account"
                className="mt-4 inline-block rounded-xl bg-[#5b3df5] px-4 py-2 text-xs font-bold text-white"
              >
                Sign in with an Organiser Account →
              </Link>
            </div>
            <form onSubmit={handleRegisterOrganiser} className="space-y-3 rounded-3xl border border-[#e4e6f0] bg-white p-6">
              <h2 className="text-base font-extrabold text-[#111319]">Become an Organiser</h2>
              <p className="text-xs text-[#5e6473]">Already signed in? Register your organiser brand to launch events, trips &amp; memberships.</p>
              {regMsg ? <div className="rounded-xl bg-[#efeafe] px-3 py-2 text-xs font-bold text-[#5b3df5]">{regMsg}</div> : null}
              <input type="text" required value={regName} onChange={(e) => setRegName(e.target.value)} placeholder="Brand / Collective Name" className="w-full rounded-xl border border-[#e4e6f0] px-3 py-2 text-xs" />
              <input type="text" required value={regLegalName} onChange={(e) => setRegLegalName(e.target.value)} placeholder="Legal Entity Name" className="w-full rounded-xl border border-[#e4e6f0] px-3 py-2 text-xs" />
              <div className="grid grid-cols-2 gap-2">
                <input type="email" required value={regEmail} onChange={(e) => setRegEmail(e.target.value)} placeholder="Contact Email" className="rounded-xl border border-[#e4e6f0] px-3 py-2 text-xs" />
                <select value={regCity} onChange={(e) => setRegCity(e.target.value)} className="rounded-xl border border-[#e4e6f0] bg-white px-3 py-2 text-xs font-bold">
                  {SEED_CITIES.map((c) => (
                    <option key={c.slug} value={c.slug}>{c.name}</option>
                  ))}
                </select>
              </div>
              <button type="submit" className="w-full rounded-xl bg-[#111319] py-2.5 text-xs font-extrabold text-white">
                Register Organiser Brand
              </button>
            </form>
          </div>
        ) : data && activeOrg ? (
          <>
            {notice ? (
              <div className="rounded-xl bg-[#dcfce7] px-4 py-2.5 text-xs font-bold text-[#16a34a]">
                {notice}
              </div>
            ) : null}

            {/* Primary 11 Organizer OS Workspace Tabs + Quick Workflow Shortcuts */}
            <div className="space-y-2 rounded-2xl border border-[#e4e6f0] bg-white p-3">
              <div className="flex flex-wrap gap-1.5">
                {OS_SECTIONS.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setSection(s.id)}
                    className={`rounded-full px-3.5 py-1.5 text-xs font-bold capitalize ${
                      section === s.id
                        ? "bg-[#5b3df5] text-white"
                        : "bg-[#f6f7fb] text-[#5e6473] hover:text-[#111319]"
                    }`}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-1.5 border-t border-[#e4e6f0] pt-2 text-[11px]">
                <span className="font-bold text-[#5e6473]">Direct Shortcuts:</span>
                {(["payments", "approvals", "guests", "storefront", "trips", "memberships"] as const).map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => openQuickShortcut(q)}
                    className="rounded-full border border-[#e4e6f0] bg-white px-2.5 py-0.5 font-bold capitalize text-[#111319] hover:border-[#5b3df5] hover:text-[#5b3df5]"
                  >
                    {q}
                  </button>
                ))}
              </div>
            </div>

            {section === "command-centre" ? (
              <CommandCentrePanel
                org={activeOrg}
                report={report}
                events={orgEvents}
                loading={reportLoading}
                error={reportError}
                onNavigate={(target) => setSection(target)}
              />
            ) : null}

            {section === "events" ? (
              <div className="space-y-4">
                <div className="flex flex-wrap gap-2">
                  {(
                    [
                      ["events", "Events & Tiers"],
                      ["trips", "Curated Group Trips"],
                      ["memberships", "Club Memberships"]
                    ] as const
                  ).map(([k, lbl]) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setEventsSubTab(k)}
                      className={`rounded-full px-3.5 py-1 text-xs font-bold ${
                        eventsSubTab === k ? "bg-[#111319] text-white" : "border border-[#e4e6f0] bg-white text-[#5e6473]"
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>

                {eventsSubTab === "trips" ? (
                  <OrganiserTripsPanel org={activeOrg} onUpdated={async (msg) => { setNotice(msg); await loadOverview(); }} />
                ) : eventsSubTab === "memberships" ? (
                  <OrganiserMembershipsPanel org={activeOrg} onUpdated={async (msg) => { setNotice(msg); await loadOverview(); }} />
                ) : (
                  <section className="grid gap-6 lg:grid-cols-12">
                    <form onSubmit={handleCreateEvent} className="space-y-3 rounded-2xl border border-[#e4e6f0] bg-white p-5 lg:col-span-5">
                      <div className="flex items-center justify-between">
                        <h2 className="text-base font-extrabold text-[#111319]">
                          {editingEventId ? "Edit Event" : "Create & Publish Event"}
                        </h2>
                        {editingEventId ? (
                          <button type="button" onClick={resetEventForm} className="text-xs font-bold text-[#dc2626]">
                            Cancel Edit
                          </button>
                        ) : null}
                      </div>
                      <input type="text" required value={evtTitle} onChange={(e) => setEvtTitle(e.target.value)} placeholder="Event title" className="w-full rounded-xl border border-[#e4e6f0] px-3 py-2 text-sm" />
                      <div className="grid grid-cols-2 gap-2">
                        <select value={evtCategory} onChange={(e) => setEvtCategory(e.target.value)} className="rounded-xl border border-[#e4e6f0] bg-white px-2.5 py-2 text-xs font-bold">
                          <option value="concerts">Concerts</option>
                          <option value="parties">Parties</option>
                          <option value="festivals">Festivals</option>
                          <option value="nightlife">Nightlife</option>
                          <option value="comedy">Comedy</option>
                          <option value="music">Music</option>
                          <option value="sports">Sports</option>
                          <option value="workshops">Workshops</option>
                          <option value="meetups">Meetups</option>
                          <option value="experiences">Experiences</option>
                        </select>
                        <select value={evtCity} onChange={(e) => setEvtCity(e.target.value)} className="rounded-xl border border-[#e4e6f0] bg-white px-2.5 py-2 text-xs font-bold">
                          {data.cities.map((c) => (
                            <option key={c.slug} value={c.slug}>{c.name}</option>
                          ))}
                        </select>
                      </div>
                      <select value={evtVenue} onChange={(e) => setEvtVenue(e.target.value)} className="w-full rounded-xl border border-[#e4e6f0] bg-white px-3 py-2 text-xs font-bold">
                        {data.venues.map((v) => (
                          <option key={v.slug} value={v.slug}>{v.name}</option>
                        ))}
                      </select>
                      <div className="grid grid-cols-2 gap-2 text-[11px]">
                        <label className="space-y-1">
                          <span className="font-bold text-[#5e6473]">Starts At</span>
                          <input type="datetime-local" value={evtStartsAt} onChange={(e) => setEvtStartsAt(e.target.value)} className="w-full rounded-xl border border-[#e4e6f0] px-2 py-1.5 text-xs" />
                        </label>
                        <label className="space-y-1">
                          <span className="font-bold text-[#5e6473]">Ends At</span>
                          <input type="datetime-local" value={evtEndsAt} onChange={(e) => setEvtEndsAt(e.target.value)} className="w-full rounded-xl border border-[#e4e6f0] px-2 py-1.5 text-xs" />
                        </label>
                      </div>
                      <label className="block space-y-1 text-[11px]">
                        <span className="font-bold text-[#5e6473]">Scheduled Public Publish Time (Optional)</span>
                        <input type="datetime-local" value={evtPublishAt} onChange={(e) => setEvtPublishAt(e.target.value)} className="w-full rounded-xl border border-[#e4e6f0] px-2 py-1.5 text-xs" />
                      </label>
                      <input type="text" required value={evtDateLabel} onChange={(e) => setEvtDateLabel(e.target.value)} placeholder="Date label" className="w-full rounded-xl border border-[#e4e6f0] px-3 py-2 text-sm" />
                      <textarea required rows={2} value={evtSummary} onChange={(e) => setEvtSummary(e.target.value)} placeholder="Event summary (min 10 chars)" className="w-full rounded-xl border border-[#e4e6f0] px-3 py-2 text-sm" />
                      <div className="space-y-2 rounded-xl bg-[#f6f7fb] p-2.5">
                        <div className="flex items-center justify-between text-[11px] font-bold text-[#5e6473]">
                          <span>Ticket Tiers ({tiersDraft.length})</span>
                          <button type="button" onClick={() => setTiersDraft((prev) => [...prev, { name: "VIP Pass", priceInr: "2499", totalQuota: "50", maxPerOrder: "4" }])} className="text-[#5b3df5]">+ Add Tier</button>
                        </div>
                        {tiersDraft.map((t, idx) => (
                          <div key={idx} className="grid grid-cols-4 gap-1.5">
                            <input type="text" value={t.name} onChange={(e) => setTiersDraft((prev) => prev.map((row, i) => (i === idx ? { ...row, name: e.target.value } : row)))} placeholder="Tier" className="rounded-lg border border-[#e4e6f0] bg-white px-2 py-1.5 text-xs" />
                            <input type="number" value={t.priceInr} onChange={(e) => setTiersDraft((prev) => prev.map((row, i) => (i === idx ? { ...row, priceInr: e.target.value } : row)))} placeholder="INR" className="rounded-lg border border-[#e4e6f0] bg-white px-2 py-1.5 text-xs" />
                            <input type="number" value={t.totalQuota} onChange={(e) => setTiersDraft((prev) => prev.map((row, i) => (i === idx ? { ...row, totalQuota: e.target.value } : row)))} placeholder="Quota" className="rounded-lg border border-[#e4e6f0] bg-white px-2 py-1.5 text-xs" />
                            <div className="flex items-center gap-1">
                              <input type="number" value={t.maxPerOrder} onChange={(e) => setTiersDraft((prev) => prev.map((row, i) => (i === idx ? { ...row, maxPerOrder: e.target.value } : row)))} placeholder="Max" className="w-full rounded-lg border border-[#e4e6f0] bg-white px-2 py-1.5 text-xs" />
                              {tiersDraft.length > 1 ? <button type="button" onClick={() => setTiersDraft((prev) => prev.filter((_, i) => i !== idx))} className="text-xs font-bold text-[#dc2626]">×</button> : null}
                            </div>
                          </div>
                        ))}
                      </div>
                      <div className="grid grid-cols-3 gap-2">
                        <input type="number" value={evtGoalTickets} onChange={(e) => setEvtGoalTickets(e.target.value)} placeholder="Goal tickets" className="rounded-xl border border-[#e4e6f0] px-2 py-1.5 text-xs" />
                        <input type="number" value={evtGoalRevenue} onChange={(e) => setEvtGoalRevenue(e.target.value)} placeholder="Goal ₹" className="rounded-xl border border-[#e4e6f0] px-2 py-1.5 text-xs" />
                        <input type="number" value={evtMaxCapacity} onChange={(e) => setEvtMaxCapacity(e.target.value)} placeholder="Max capacity" className="rounded-xl border border-[#e4e6f0] px-2 py-1.5 text-xs" />
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <label className="flex items-center gap-1.5 font-bold text-[#374151]">
                          <input type="checkbox" checked={evtApprovalRequired} onChange={(e) => setEvtApprovalRequired(e.target.checked)} />
                          Require Guest Approval
                        </label>
                        <label className="flex items-center gap-1.5 font-bold text-[#5b3df5]">
                          <input type="checkbox" checked={evtRsvpEnabled} onChange={(e) => setEvtRsvpEnabled(e.target.checked)} />
                          Enable Free RSVP Guestlist
                        </label>
                        <select value={evtVisibility} onChange={(e) => setEvtVisibility(e.target.value as "PUBLIC" | "UNLISTED" | "INVITE_ONLY")} className="rounded-lg border border-[#e4e6f0] bg-white px-2 py-1 text-xs font-bold">
                          <option value="PUBLIC">Public</option>
                          <option value="UNLISTED">Unlisted Link</option>
                          <option value="INVITE_ONLY">Invite Only</option>
                        </select>
                      </div>
                      {evtRsvpEnabled ? (
                        <div className="grid grid-cols-2 gap-2">
                          <input type="number" min={1} value={evtRsvpCapacity} onChange={(e) => setEvtRsvpCapacity(e.target.value)} placeholder="RSVP capacity (blank=open)" className="rounded-xl border border-[#e4e6f0] px-2 py-1.5 text-xs" />
                          <input type="number" min={1} max={10} value={evtRsvpMaxGuests} onChange={(e) => setEvtRsvpMaxGuests(e.target.value)} placeholder="Max guests per RSVP" className="rounded-xl border border-[#e4e6f0] px-2 py-1.5 text-xs" />
                        </div>
                      ) : null}
                      <div className="grid grid-cols-2 gap-2">
                        <button type="submit" className="rounded-xl bg-[#5b3df5] py-2.5 text-xs font-extrabold text-white">
                          {editingEventId ? "Save Event Changes" : "Publish Event"}
                        </button>
                        <button type="button" onClick={() => void saveEventWithStatus("DRAFT")} className="rounded-xl border border-[#e4e6f0] bg-[#f6f7fb] py-2.5 text-xs font-extrabold text-[#111319]">
                          Save Draft
                        </button>
                      </div>
                    </form>

                    <div className="space-y-3 lg:col-span-7">
                      {orgEvents.map((evt) => (
                        <div key={evt.id} className="rounded-2xl border border-[#e4e6f0] bg-white p-4">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div>
                              <div className="text-sm font-extrabold text-[#111319]">{evt.title}</div>
                              <div className="text-xs text-[#5e6473]">
                                {evt.dateLabel} · {evt.venueName} · Status: <strong>{evt.lifecycleStatus ?? "PUBLISHED"}</strong>
                                {evt.publishAt ? ` · Scheduled ${new Date(evt.publishAt).toLocaleString("en-IN")}` : ""}
                              </div>
                            </div>
                            <div className="flex flex-wrap gap-1.5 text-[11px] font-bold">
                              <Link href={`/events/${evt.slug}`} className="rounded-lg border border-[#e4e6f0] px-2.5 py-1">Preview</Link>
                              <button type="button" onClick={() => startEditEvent(evt)} className="rounded-lg border border-[#111319] px-2.5 py-1 text-[#111319]">Edit</button>
                              <button type="button" onClick={() => setDupTargetId(dupTargetId === evt.id ? null : evt.id)} className="rounded-lg border border-[#5b3df5] px-2.5 py-1 text-[#5b3df5]">Run it again</button>
                              <button type="button" onClick={() => setQuestionEventId(questionEventId === evt.id ? null : evt.id)} className="rounded-lg border border-[#e4e6f0] px-2.5 py-1">Questions</button>
                              <button type="button" onClick={() => void handleLifecycleToggle(evt, "PAUSED")} className="rounded-lg border border-[#d97706] px-2.5 py-1 text-[#d97706]">Pause</button>
                              <button type="button" onClick={() => void handleLifecycleToggle(evt, "PUBLISHED")} className="rounded-lg border border-[#16a34a] px-2.5 py-1 text-[#16a34a]">Publish</button>
                              <button type="button" onClick={() => void handleLifecycleToggle(evt, "CANCELLED")} className="rounded-lg border border-[#dc2626] px-2.5 py-1 text-[#dc2626]">Cancel</button>
                            </div>
                          </div>
                          {dupTargetId === evt.id ? (
                            <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl bg-[#efeafe] p-3 text-xs">
                              <input type="text" value={dupDateLabel} onChange={(e) => setDupDateLabel(e.target.value)} placeholder="New date label" className="flex-1 rounded-lg border border-[#e4e6f0] bg-white px-2.5 py-1.5 text-xs" />
                              <button type="button" onClick={() => void handleDuplicateEvent(evt.id)} className="rounded-lg bg-[#5b3df5] px-3 py-1.5 font-bold text-white">Create Draft Copy</button>
                            </div>
                          ) : null}
                          {questionEventId === evt.id ? (
                            <OrganiserQuestionBuilder event={evt} onSaved={async (msg) => { setNotice(msg); await loadOverview(); }} />
                          ) : null}
                        </div>
                      ))}
                    </div>
                  </section>
                )}
              </div>
            ) : null}

            {section === "ticket-ops" ? (
              <div className="space-y-4">
                <div className="flex flex-wrap gap-2">
                  {(
                    [
                      ["payments", "Direct UPI & Payments"],
                      ["approvals", "Guest Approvals Queue"],
                      ["guests", "Guest List & CSV"],
                      ["orders", "Orders & Refunds"]
                    ] as const
                  ).map(([sub, lbl]) => (
                    <button
                      key={sub}
                      type="button"
                      onClick={() => setTicketSubTab(sub)}
                      className={`rounded-full px-3.5 py-1 text-xs font-bold ${
                        ticketSubTab === sub ? "bg-[#111319] text-white" : "border border-[#e4e6f0] bg-white text-[#5e6473]"
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>

                {ticketSubTab === "payments" ? (
                  <div className="space-y-6">
                    <OrganiserPaymentInbox
                      organizationId={activeOrg.id}
                      onDecision={async (msg) => { setNotice(msg); await loadOverview(); }}
                    />
                    <OrganiserPaymentsPanel org={activeOrg} onUpdated={async (msg) => { setNotice(msg); await loadOverview(); }} />
                  </div>
                ) : ticketSubTab === "approvals" ? (
                  <OrganiserApprovalsPanel onUpdated={async (msg) => { setNotice(msg); await loadOverview(); }} />
                ) : ticketSubTab === "guests" ? (
                  <OrganiserGuestListPanel events={orgEvents} onUpdated={async (msg) => { setNotice(msg); await loadOverview(); }} />
                ) : (
                  <section className="space-y-4">
                    <div className="rounded-2xl border border-[#e4e6f0] bg-white p-5">
                      <h2 className="text-base font-extrabold text-[#111319]">Refund Requests ({orgRefunds.length})</h2>
                      <div className="mt-3 space-y-2 text-xs">
                        {orgRefunds.length === 0 ? (
                          <p className="text-[#5e6473]">No refund requests yet.</p>
                        ) : (
                          orgRefunds.map((r) => (
                            <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#f6f7fb] p-3">
                              <div>
                                <div className="font-bold">{r.bookingId} · {formatInr(r.amountInr)} · {r.status}</div>
                                <div className="text-[#5e6473]">{r.reason}</div>
                              </div>
                              <div className="flex gap-2">
                                {r.status === "REQUESTED" ? (
                                  <>
                                    <button type="button" onClick={() => void handleRefundDecision(r.id, "APPROVED")} className="rounded-lg bg-[#16a34a] px-3 py-1 font-bold text-white">Approve</button>
                                    <button type="button" onClick={() => void handleRefundDecision(r.id, "REJECTED")} className="rounded-lg bg-[#dc2626] px-3 py-1 font-bold text-white">Reject</button>
                                  </>
                                ) : null}
                                {r.status === "APPROVED" ? (
                                  <button type="button" onClick={() => void handleRefundDecision(r.id, "PROCESSED")} className="rounded-lg bg-[#5b3df5] px-3 py-1 font-bold text-white">Mark Refund Processed</button>
                                ) : null}
                              </div>
                            </div>
                          ))
                        )}
                      </div>
                    </div>

                    <div className="rounded-2xl border border-[#e4e6f0] bg-white p-5">
                      <h2 className="text-base font-extrabold text-[#111319]">Attendees &amp; Orders ({orgBookings.length})</h2>
                      <div className="mt-3 space-y-2 text-xs">
                        {orgBookings.map((b) => (
                          <div key={b.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#e4e6f0] p-3">
                            <div>
                              <div className="font-bold">{b.referenceCode} · {b.attendeeName} ({b.attendeeEmail})</div>
                              <div className="text-[#5e6473]">{b.eventTitle} · {b.paymentChannel ?? "DEMO_SANDBOX"} {b.referralCode ? `· Ref: ${b.referralCode}` : ""}</div>
                            </div>
                            <div className="font-bold">{formatInr(b.totalInr)} · {b.status}</div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </section>
                )}
              </div>
            ) : null}

            {section === "creators" ? (
              <CreatorsPanel org={activeOrg} events={orgEvents} onUpdated={async (msg) => { setNotice(msg); await loadOverview(); }} />
            ) : null}

            {section === "promoters" ? (
              <PromotersGrowthPanel org={activeOrg} events={orgEvents} onUpdated={async (msg) => { setNotice(msg); await loadOverview(); }} />
            ) : null}

            {section === "campaigns" ? (
              <CampaignStudioPanel org={activeOrg} events={orgEvents} onUpdated={async (msg) => { setNotice(msg); await loadOverview(); }} />
            ) : null}

            {section === "customers" ? <CustomerWorkspacePanel org={activeOrg} events={orgEvents} /> : null}

            {section === "crm" ? (
              <AttendeeCrmPanel org={activeOrg} eventId={selectedEventId || undefined} />
            ) : null}

            {section === "comms" ? (
              <WhatsAppCommsPanel org={activeOrg} events={orgEvents} onUpdated={async (msg) => { setNotice(msg); await loadOverview(); }} />
            ) : null}

            {section === "analytics" ? (
              <AnalyticsReportsPanel report={report} organizationId={activeOrg?.id} />
            ) : null}

            {section === "finance" ? (
              <section className="space-y-4">
                {(() => {
                  const summary = (data.financeSummaries ?? []).find((fs) => !activeOrg || fs.organizationId === activeOrg.id);
                  if (!summary) return null;
                  return (
                    <div className="grid gap-3 rounded-2xl border border-[#e4e6f0] bg-white p-5 sm:grid-cols-3 lg:grid-cols-6">
                      <div>
                        <div className="text-[11px] font-bold text-[#5e6473]">Unsettled Gross</div>
                        <div className="text-base font-extrabold text-[#111319]">{formatInr(summary.unsettledGrossInr)}</div>
                      </div>
                      <div>
                        <div className="text-[11px] font-bold text-[#5e6473]">Fees &amp; GST</div>
                        <div className="text-base font-extrabold text-[#111319]">{formatInr(summary.unsettledFeesInr)}</div>
                      </div>
                      <div>
                        <div className="text-[11px] font-bold text-[#5e6473]">Refunds</div>
                        <div className="text-base font-extrabold text-[#dc2626]">{formatInr(summary.unsettledRefundsInr)}</div>
                      </div>
                      <div>
                        <div className="text-[11px] font-bold text-[#5e6473]">Commission Debits</div>
                        <div className="text-base font-extrabold text-[#d97706]">{formatInr(summary.unsettledCommissionDebitsInr)}</div>
                      </div>
                      <div>
                        <div className="text-[11px] font-bold text-[#5e6473]">Previous Payouts</div>
                        <div className="text-base font-extrabold text-[#111319]">{formatInr(summary.previousPayoutsInr)}</div>
                      </div>
                      <div>
                        <div className="text-[11px] font-bold text-[#5e6473]">Available Balance</div>
                        <div className="text-base font-extrabold text-[#16a34a]">{formatInr(summary.currentAvailableBalanceInr)}</div>
                      </div>
                    </div>
                  );
                })()}
                <div className="rounded-2xl border border-[#e4e6f0] bg-white p-5">
                  <h2 className="text-base font-extrabold text-[#111319]">Settlement Batches ({orgSettlements.length})</h2>
                  <div className="mt-3 space-y-2 text-xs">
                    {orgSettlements.map((s) => (
                      <div key={s.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#f6f7fb] p-3">
                        <div>
                          <div className="font-bold">{s.periodLabel} · {s.status}</div>
                          <div className="text-[11px] text-[#5e6473]">
                            Gross {formatInr(s.grossInr)} − Fees {formatInr(s.feesInr)} − Refunds {formatInr(s.refundsInr)} − Commissions {formatInr(s.commissionDebitsInr ?? 0)}
                          </div>
                        </div>
                        <span className="font-extrabold text-[#16a34a]">Net: {formatInr(s.netPayoutInr)}</span>
                      </div>
                    ))}
                  </div>
                </div>
                <div className="rounded-2xl border border-[#e4e6f0] bg-white p-5">
                  <h2 className="text-base font-extrabold text-[#111319]">Append-Only Financial Ledger ({orgLedger.length})</h2>
                  <div className="mt-3 space-y-1.5 text-xs">
                    {orgLedger.slice(0, 30).map((l) => (
                      <div key={l.id} className="flex justify-between rounded-lg bg-[#f6f7fb] px-3 py-2">
                        <span>{l.entryType} · {l.note}</span>
                        <span className="font-bold">{formatInr(l.amountInr)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </section>
            ) : null}

            {section === "team" ? (
              <section className="rounded-2xl border border-[#e4e6f0] bg-white p-5">
                <h2 className="text-base font-extrabold text-[#111319]">Team, Event Staff &amp; Permissions</h2>
                <form onSubmit={handleInviteStaff} className="mt-3 grid gap-3 sm:grid-cols-4">
                  <input type="email" required value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} placeholder="team@example.com" className="rounded-xl border border-[#e4e6f0] px-3 py-2 text-xs" />
                  <select value={inviteRole} onChange={(e) => setInviteRole(e.target.value)} className="rounded-xl border border-[#e4e6f0] bg-white px-3 py-2 text-xs font-bold">
                    <option value="checkin_staff">Check-in Staff</option>
                    <option value="box_office">Box Office</option>
                    <option value="event_manager">Event Manager</option>
                    <option value="organiser_admin">Organiser Admin</option>
                    <option value="venue_manager">Venue Manager</option>
                  </select>
                  <select value={inviteEventId} onChange={(e) => setInviteEventId(e.target.value)} className="rounded-xl border border-[#e4e6f0] bg-white px-3 py-2 text-xs font-bold">
                    {orgEvents.map((e) => (
                      <option key={e.id} value={e.id}>{e.title}</option>
                    ))}
                  </select>
                  <button type="submit" className="rounded-xl bg-[#5b3df5] px-4 py-2 text-xs font-bold text-white">Send Invite</button>
                </form>
                <div className="mt-4 space-y-2 text-xs">
                  {orgInvites.map((inv) => (
                    <div key={inv.id} className="flex justify-between rounded-xl bg-[#f6f7fb] px-3 py-2">
                      <span>{inv.email} · {inv.role}</span>
                      <span className="font-bold text-[#5b3df5]">{inv.status}</span>
                    </div>
                  ))}
                </div>
              </section>
            ) : null}

            {section === "settings" ? (
              <div className="space-y-4">
                <OrganiserStorefrontPanel org={activeOrg} onSaved={async (msg) => { setNotice(msg); await loadOverview(); }} />
                <OrganiserPaymentsPanel org={activeOrg} onUpdated={async (msg) => { setNotice(msg); await loadOverview(); }} />
              </div>
            ) : null}
          </>
        ) : null}
      </main>
    </div>
  );
}
