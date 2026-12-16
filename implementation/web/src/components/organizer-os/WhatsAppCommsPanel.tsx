"use client";

import { useCallback, useEffect, useState } from "react";
import {
  type AttendeeSegmentKey,
  type CommunicationConsentRecord,
  type CommunicationOutboxRecord,
  type CommunicationTemplateRecord,
  type Organization,
  type PulseEvent
} from "@nightlifez/shared";
import { WhatsAppOpsChecks, type WhatsAppOpsChecksData } from "./WhatsAppOpsChecks";

export function WhatsAppCommsPanel({
  org,
  events,
  onUpdated
}: {
  org: Organization;
  events: PulseEvent[];
  onUpdated: (msg: string) => Promise<void>;
}) {
  const [providerStatus, setProviderStatus] = useState<{ enabled: boolean; configured: boolean; apiVersion: string } | null>(null);
  const [templates, setTemplates] = useState<CommunicationTemplateRecord[]>([]);
  const [consents, setConsents] = useState<CommunicationConsentRecord[]>([]);
  const [outbox, setOutbox] = useState<CommunicationOutboxRecord[]>([]);
  const [whatsappChecks, setWhatsappChecks] = useState<WhatsAppOpsChecksData | null>(null);

  // Consent recording
  const [consentPhone, setConsentPhone] = useState("");
  const [consentPurpose, setConsentPurpose] = useState<"TRANSACTIONAL" | "MARKETING">("MARKETING");
  const [consentStatus, setConsentStatus] = useState<"OPTED_IN" | "OPTED_OUT">("OPTED_IN");

  // Schedule/send form
  const [purpose, setPurpose] = useState<"TRANSACTIONAL" | "MARKETING">("TRANSACTIONAL");
  const [segment, setSegment] = useState<AttendeeSegmentKey | "CUSTOM">("UPCOMING");
  const [customPhone, setCustomPhone] = useState("");
  const [customName, setCustomName] = useState("");
  const [templateId, setTemplateId] = useState("");
  const [renderedBody, setRenderedBody] = useState("Event reminder: doors open at 7 PM. Keep your QR ticket ready.");
  const [scheduledFor, setScheduledFor] = useState("");
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch(`/api/organiser/comms?organizationId=${encodeURIComponent(org.id)}`);
    if (res.ok) {
      const data = await res.json();
      setProviderStatus(data.providerStatus ?? null);
      const tpls: CommunicationTemplateRecord[] = data.templates ?? [];
      setTemplates(tpls);
      if (tpls[0] && !templateId) setTemplateId(tpls[0].id);
      setConsents(data.consents ?? []);
      setOutbox(data.outbox ?? []);
    }
    const health = await fetch(`/api/organiser/whatsapp-health?organizationId=${encodeURIComponent(org.id)}`);
    if (health.ok) setWhatsappChecks(await health.json());
  }, [org.id, templateId]);

  useEffect(() => {
    void load();
  }, [load]);

  /** Settle a delivery WhatsApp may or may not have accepted, after checking with the recipient. */
  async function handleResolveDelivery(outboxId: string, resolution: "MARK_DELIVERED" | "RESEND") {
    setError(null);
    const res = await fetch("/api/organiser/comms/delivery", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ organizationId: org.id, outboxId, resolution })
    });
    if (!res.ok) {
      const data = await res.json().catch(() => null);
      setError(data?.error ?? "Could not resolve the delivery.");
      return;
    }
    await load();
  }

  async function handleSaveConsent(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const res = await fetch("/api/organiser/crm", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        organizationId: org.id,
        phone: consentPhone,
        purpose: consentPurpose,
        status: consentStatus,
        source: "organizer_comms_console"
      })
    });
    const json = await res.json();
    if (!res.ok) {
      setError(json?.error ?? "Could not record consent");
      return;
    }
    setConsentPhone("");
    await load();
    await onUpdated(`DPDP consent updated: ${json.consent.purpose} → ${json.consent.status}.`);
  }

  async function handleQueueComms(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const res = await fetch("/api/organiser/comms", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        organizationId: org.id,
        eventId: events[0]?.id ?? null,
        templateId: templateId || null,
        purpose,
        segment,
        ...(segment === "CUSTOM"
          ? { recipients: [{ phone: customPhone, name: customName || "Guest", variables: {} }] }
          : {}),
        renderedBody,
        scheduledFor: scheduledFor || null,
        timezone: "Asia/Kolkata",
        dispatchNow: !scheduledFor
      })
    });
    const json = await res.json();
    if (!res.ok) {
      setError(json?.error ?? "Failed to queue WhatsApp communication");
      return;
    }
    await load();
    await onUpdated(
      `Queued ${json.queued?.length ?? 0} message(s); suppressed ${json.suppressedCount ?? 0} lacking consent.`
    );
  }

  async function handleProcessOutbox(retryFailed = false) {
    setError(null);
    const res = await fetch("/api/organiser/comms", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ organizationId: org.id, retryFailed })
    });
    const json = await res.json();
    if (!res.ok) {
      setError(json?.error ?? "Outbox dispatch failed");
      return;
    }
    await load();
    await onUpdated(
      `Outbox processed: ${json.dispatch.sent} Meta sent, ${json.dispatch.simulatedSandbox} sandbox-simulated, ${json.dispatch.failed} failed.`
    );
  }

  return (
    <section className="space-y-4">
      <div className="rounded-2xl border border-[#e4e6f0] bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-extrabold text-[#111319]">WhatsApp Cloud API &amp; DPDP Consent Centre</h2>
            <p className="mt-1 text-xs text-[#5e6473]">
              Transactional vs marketing consent enforced before every outbox dispatch. Unconfigured non-prod sends remain marked SIMULATED_SANDBOX (never falsely marked DELIVERED).
            </p>
          </div>
          <span className={`rounded-full px-3 py-1 text-[11px] font-bold ${
            providerStatus?.configured ? "bg-[#dcfce7] text-[#16a34a]" : "bg-[#fef3c7] text-[#d97706]"
          }`}>
            {providerStatus?.configured
              ? `Meta Cloud API Active (${providerStatus.apiVersion})`
              : "Sandbox Mode (Meta Credentials Unconfigured)"}
          </span>
        </div>
        {error ? <p className="mt-2 rounded-xl bg-[#fee2e2] px-3 py-2 text-xs font-bold text-[#dc2626]">{error}</p> : null}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <form onSubmit={handleSaveConsent} className="space-y-2.5 rounded-2xl border border-[#e4e6f0] bg-white p-5">
          <h3 className="text-sm font-extrabold text-[#111319]">Record / Withdraw Consent (DPDP)</h3>
          <input type="text" required value={consentPhone} onChange={(e) => setConsentPhone(e.target.value)} placeholder="Phone (+919876543210)" className="w-full rounded-xl border border-[#e4e6f0] px-3 py-2 text-xs" />
          <div className="grid grid-cols-2 gap-2">
            <select value={consentPurpose} onChange={(e) => setConsentPurpose(e.target.value as "TRANSACTIONAL" | "MARKETING")} className="rounded-xl border border-[#e4e6f0] bg-white px-3 py-2 text-xs font-bold">
              <option value="MARKETING">Marketing Broadcasts</option>
              <option value="TRANSACTIONAL">Transactional Alerts</option>
            </select>
            <select value={consentStatus} onChange={(e) => setConsentStatus(e.target.value as "OPTED_IN" | "OPTED_OUT")} className="rounded-xl border border-[#e4e6f0] bg-white px-3 py-2 text-xs font-bold">
              <option value="OPTED_IN">OPTED IN</option>
              <option value="OPTED_OUT">OPTED OUT (Suppress)</option>
            </select>
          </div>
          <button type="submit" className="w-full rounded-xl bg-[#111319] py-2 text-xs font-bold text-white">Save Consent Preference</button>
          <div className="pt-1 text-[11px] text-[#5e6473]">Tracked consent records: {consents.length}</div>
        </form>

        <form onSubmit={handleQueueComms} className="space-y-2.5 rounded-2xl border border-[#e4e6f0] bg-white p-5">
          <h3 className="text-sm font-extrabold text-[#111319]">Schedule / Send WhatsApp Campaign</h3>
          <div className="grid grid-cols-2 gap-2">
            <select value={purpose} onChange={(e) => setPurpose(e.target.value as "TRANSACTIONAL" | "MARKETING")} className="rounded-xl border border-[#e4e6f0] bg-white px-3 py-2 text-xs font-bold">
              <option value="TRANSACTIONAL">Transactional Utility</option>
              <option value="MARKETING">Marketing Promo</option>
            </select>
            <select value={segment} onChange={(e) => setSegment(e.target.value as AttendeeSegmentKey | "CUSTOM")} className="rounded-xl border border-[#e4e6f0] bg-white px-3 py-2 text-xs font-bold">
              <option value="UPCOMING">Segment: Upcoming Bookings</option>
              <option value="VIP">Segment: VIP Customers</option>
              <option value="REPEAT">Segment: Repeat Buyers</option>
              <option value="CUSTOM">Single Custom Recipient</option>
            </select>
          </div>
          {segment === "CUSTOM" ? (
            <div className="grid grid-cols-2 gap-2">
              <input type="text" required value={customName} onChange={(e) => setCustomName(e.target.value)} placeholder="Recipient name" className="rounded-xl border border-[#e4e6f0] px-3 py-2 text-xs" />
              <input type="text" required value={customPhone} onChange={(e) => setCustomPhone(e.target.value)} placeholder="Phone (+91...)" className="rounded-xl border border-[#e4e6f0] px-3 py-2 text-xs" />
            </div>
          ) : null}
          <select value={templateId} onChange={(e) => setTemplateId(e.target.value)} className="w-full rounded-xl border border-[#e4e6f0] bg-white px-3 py-2 text-xs font-bold">
            {templates.map((t) => (
              <option key={t.id} value={t.id}>{t.name} ({t.category} · {t.approvalStatus})</option>
            ))}
          </select>
          <textarea rows={2} required value={renderedBody} onChange={(e) => setRenderedBody(e.target.value)} className="w-full rounded-xl border border-[#e4e6f0] px-3 py-2 text-xs" />
          <div className="flex flex-wrap gap-2">
            <input type="datetime-local" value={scheduledFor} onChange={(e) => setScheduledFor(e.target.value)} className="rounded-xl border border-[#e4e6f0] px-3 py-2 text-xs" />
            <button type="submit" className="flex-1 rounded-xl bg-[#5b3df5] px-4 py-2 text-xs font-bold text-white">
              {scheduledFor ? "Schedule IST Outbox" : "Queue & Dispatch"}
            </button>
          </div>
        </form>
      </div>

      <div className="rounded-2xl border border-[#e4e6f0] bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-extrabold text-[#111319]">Communication Outbox &amp; Webhook Status ({outbox.length})</h3>
          <div className="flex gap-2">
            <button type="button" onClick={() => void handleProcessOutbox(false)} className="rounded-xl border border-[#e4e6f0] px-3 py-1.5 text-xs font-bold text-[#111319]">Process Due</button>
            <button type="button" onClick={() => void handleProcessOutbox(true)} className="rounded-xl border border-[#e4e6f0] px-3 py-1.5 text-xs font-bold text-[#d97706]">Retry Failed</button>
          </div>
        </div>
        <WhatsAppOpsChecks data={whatsappChecks} />
        <div className="mt-3 space-y-2 text-xs">
          {outbox.length === 0 ? (
            <p className="text-[#5e6473]">No messages queued yet.</p>
          ) : (
            outbox.slice(0, 20).map((m) => (
              <div key={m.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#f6f7fb] p-3">
                <div>
                  <span className="font-bold text-[#111319]">{m.recipientName}</span> · <span className="text-[#5e6473]">{m.purpose} · {m.provider}</span>
                  <div className="text-[#5e6473]">{m.renderedBody}</div>
                  {m.failureReason ? <div className="text-[#dc2626]">{m.failureReason}</div> : null}
                  {m.status === "UNCERTAIN" ? (
                    <div className="mt-1 flex gap-2">
                      <button type="button" onClick={() => void handleResolveDelivery(m.id, "MARK_DELIVERED")} className="rounded-lg border border-[#e4e6f0] px-2 py-1 text-[10px] font-bold text-[#16a34a]">
                        Customer has it
                      </button>
                      <button type="button" onClick={() => void handleResolveDelivery(m.id, "RESEND")} className="rounded-lg border border-[#e4e6f0] px-2 py-1 text-[10px] font-bold text-[#d97706]">
                        Not received: resend
                      </button>
                    </div>
                  ) : null}
                </div>
                <span className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                  m.status === "DELIVERED" || m.status === "READ" ? "bg-[#dcfce7] text-[#16a34a]" :
                  m.status === "SUPPRESSED" || m.status === "FAILED" ? "bg-[#fee2e2] text-[#dc2626]" :
                  m.status === "UNCERTAIN" || m.status === "SENDING" ? "bg-[#fef3c7] text-[#b45309]" :
                  "bg-[#efeafe] text-[#5b3df5]"
                }`}>
                  {m.status}
                </span>
              </div>
            ))
          )}
        </div>
      </div>
    </section>
  );
}
