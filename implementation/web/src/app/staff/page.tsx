"use client";

import Link from "next/link";
import jsQR from "jsqr";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  type EventRsvpRecord,
  type PulseEvent,
  type TicketPass,
  type TicketScanLog
} from "@nightlifez/shared";
import { PartnerHeader } from "@/components/PartnerHeader";

interface OfflineQueueItem {
  clientScanId: string;
  ticketCodeOrToken: string;
  scannedAt: string;
}

interface AttendanceSummary {
  totalTickets: number;
  checkedInTickets: number;
  confirmedRsvps: number;
  checkedInRsvps: number;
  remainingToCheckIn: number;
}

interface SyncConflictItem {
  ticketCode?: string;
  result: string;
  message: string;
}

const OFFLINE_STORAGE_KEY = "nightlifez_offline_scan_queue_v1";

export default function StaffScannerPage() {
  const [events, setEvents] = useState<PulseEvent[]>([]);
  const [selectedEventId, setSelectedEventId] = useState<string>("");
  const [recentScans, setRecentScans] = useState<TicketScanLog[]>([]);
  const [attendanceByEvent, setAttendanceByEvent] = useState<Record<string, AttendanceSummary>>({});
  const [ticketInput, setTicketInput] = useState("");
  const [lookupQuery, setLookupQuery] = useState("");
  const [lookupResults, setLookupResults] = useState<TicketPass[]>([]);
  const [lookupRsvps, setLookupRsvps] = useState<EventRsvpRecord[]>([]);
  const [offlineMode, setOfflineMode] = useState(false);
  const [offlineQueue, setOfflineQueue] = useState<OfflineQueueItem[]>([]);
  const [syncConflicts, setSyncConflicts] = useState<SyncConflictItem[]>([]);
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const lastDecodedRef = useRef<{ value: string; at: number } | null>(null);
  const [lastOutcome, setLastOutcome] = useState<{
    valid: boolean;
    result: string;
    message: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [canBoxOfficeSell, setCanBoxOfficeSell] = useState(false);
  const [walkInName, setWalkInName] = useState("");
  const [walkInEmail, setWalkInEmail] = useState("");
  const [walkInTierId, setWalkInTierId] = useState("");
  const [walkInType, setWalkInType] = useState<"WALK_IN_CASH" | "VIP" | "COMPLIMENTARY">("WALK_IN_CASH");
  const [boxOfficeNotice, setBoxOfficeNotice] = useState<string | null>(null);

  async function loadStaffEvents() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/staff/events");
      const json = await res.json();
      if (!res.ok) {
        setError(json?.error ?? "Access denied");
        return;
      }
      setEvents(json.events ?? []);
      setRecentScans(json.recentScans ?? []);
      setAttendanceByEvent(json.attendanceByEvent ?? {});
      setCanBoxOfficeSell(Boolean(json.canBoxOfficeSell));
      if (json.events?.length > 0 && !selectedEventId) {
        const urlEvent =
          typeof window !== "undefined"
            ? new URLSearchParams(window.location.search).get("event")
            : null;
        const matched = urlEvent
          ? (json.events as PulseEvent[]).find((ev) => ev.id === urlEvent)
          : null;
        const chosen = matched ?? json.events[0];
        setSelectedEventId(chosen.id);
        setWalkInTierId(chosen.tiers?.[0]?.id ?? "");
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadStaffEvents();
    try {
      const saved = localStorage.getItem(OFFLINE_STORAGE_KEY);
      if (saved) setOfflineQueue(JSON.parse(saved) as OfflineQueueItem[]);
    } catch {
      // Ignore storage errors
    }
  }, []);

  const saveQueue = useCallback((next: OfflineQueueItem[]) => {
    setOfflineQueue(next);
    try {
      localStorage.setItem(OFFLINE_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore
    }
  }, []);

  const performScan = useCallback(
    async (rawCode: string) => {
      const cleaned = rawCode.trim();
      if (!selectedEventId || !cleaned) return;

      if (offlineMode) {
        const item: OfflineQueueItem = {
          clientScanId: `off_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          ticketCodeOrToken: cleaned,
          scannedAt: new Date().toISOString()
        };
        saveQueue([item, ...offlineQueue]);
        setTicketInput("");
        setLastOutcome({
          valid: true,
          result: "QUEUED_OFFLINE",
          message: `Saved ${cleaned} to offline gate queue. Sync when online to validate & detect conflicts.`
        });
        return;
      }

      const res = await fetch("/api/staff/scan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          eventId: selectedEventId,
          ticketCodeOrToken: cleaned,
          deviceId: "web-gate-console"
        })
      });
      const json = await res.json();
      if (!res.ok) {
        setLastOutcome({ valid: false, result: "DENIED", message: json?.error ?? "Scan failed" });
        return;
      }
      setLastOutcome({ valid: json.valid, result: json.result, message: json.message });
      setTicketInput("");
      await loadStaffEvents();
    },
    [selectedEventId, offlineMode, offlineQueue, saveQueue]
  );

  async function handleScanSubmit(e: React.FormEvent) {
    e.preventDefault();
    await performScan(ticketInput);
  }

  function stopCameraScanner() {
    setCameraActive(false);
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }

  async function startCameraScanner() {
    setCameraError(null);
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setCameraError("Camera access is not supported in this browser/context. Use manual lookup or code entry.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" } },
        audio: false
      });
      streamRef.current = stream;
      setCameraActive(true);
      setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play().catch(() => {});
        }
      }, 40);
    } catch (err) {
      const msg =
        err instanceof Error && err.name === "NotAllowedError"
          ? "Camera permission was denied. Allow camera access in browser settings or use manual lookup."
          : err instanceof Error
          ? err.message
          : "Unable to access device camera.";
      setCameraError(msg);
      setCameraActive(false);
    }
  }

  useEffect(() => {
    if (!cameraActive) return;
    let cancelled = false;
    let rafId = 0;

    type BarcodeDetectorCtor = new (opts?: { formats?: string[] }) => {
      detect: (source: HTMLVideoElement | HTMLCanvasElement) => Promise<Array<{ rawValue?: string }>>;
    };
    const nativeDetectorCtor =
      typeof window !== "undefined"
        ? ((window as unknown as { BarcodeDetector?: BarcodeDetectorCtor }).BarcodeDetector ?? null)
        : null;
    const detector = nativeDetectorCtor ? new nativeDetectorCtor({ formats: ["qr_code"] }) : null;

    const tick = async () => {
      if (cancelled) return;
      const video = videoRef.current;
      const canvas = canvasRef.current;
      if (video && canvas && video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
        let foundCode: string | null = null;
        if (detector) {
          try {
            const barcodes = await detector.detect(video);
            foundCode = barcodes[0]?.rawValue?.trim() || null;
          } catch {
            // fallback to jsqr
          }
        }
        if (!foundCode) {
          canvas.width = video.videoWidth;
          canvas.height = video.videoHeight;
          const ctx = canvas.getContext("2d", { willReadFrequently: true });
          if (ctx) {
            ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
            const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
            const decoded = jsQR(imgData.data, imgData.width, imgData.height);
            foundCode = decoded?.data?.trim() || null;
          }
        }
        if (foundCode) {
          const now = Date.now();
          const last = lastDecodedRef.current;
          if (!last || last.value !== foundCode || now - last.at > 1800) {
            lastDecodedRef.current = { value: foundCode, at: now };
            setTicketInput(foundCode);
            await performScan(foundCode);
          }
        }
      }
      if (!cancelled) {
        rafId = window.requestAnimationFrame(() => {
          void tick();
        });
      }
    };

    rafId = window.requestAnimationFrame(() => {
      void tick();
    });

    return () => {
      cancelled = true;
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [cameraActive, performScan]);

  useEffect(() => {
    return () => {
      if (streamRef.current) {
        for (const track of streamRef.current.getTracks()) track.stop();
      }
    };
  }, []);

  async function handleSyncQueue() {
    if (!selectedEventId || offlineQueue.length === 0) return;
    const res = await fetch("/api/staff/sync", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        eventId: selectedEventId,
        deviceId: "web-gate-console",
        scans: offlineQueue
      })
    });
    const json = await res.json();
    if (!res.ok) {
      setLastOutcome({ valid: false, result: "SYNC_ERROR", message: json?.error ?? "Sync failed" });
      return;
    }
    const conflicts = (json.results ?? []).filter((r: { result: string }) => r.result !== "VALID") as SyncConflictItem[];
    setSyncConflicts(conflicts);
    saveQueue([]);
    setLastOutcome({
      valid: conflicts.length === 0,
      result: conflicts.length > 0 ? "SYNC_WITH_CONFLICTS" : "SYNC_COMPLETE",
      message: `Synced ${json.results.length} offline scan(s). ${conflicts.length} conflict/rejected item(s).`
    });
    await loadStaffEvents();
  }

  async function handleLookup(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedEventId) return;
    const res = await fetch(
      `/api/staff/lookup?eventId=${encodeURIComponent(selectedEventId)}&q=${encodeURIComponent(lookupQuery)}`
    );
    const json = await res.json();
    if (res.ok) {
      setLookupResults(json.tickets ?? []);
      setLookupRsvps(json.rsvps ?? []);
    }
  }

  async function handleBoxOfficeIssue(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedEventId) return;
    setBoxOfficeNotice(null);
    const activeEvt = events.find((ev) => ev.id === selectedEventId);
    const tierId = walkInTierId || activeEvt?.tiers?.[0]?.id || "";
    const res = await fetch("/api/staff/boxoffice/issue", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        eventId: selectedEventId,
        tierId,
        fullName: walkInName,
        email: walkInEmail,
        guestType: walkInType
      })
    });
    const json = await res.json();
    if (!res.ok) {
      setBoxOfficeNotice(json?.error ?? "Could not issue pass");
      return;
    }
    const code = json.booking?.tickets?.[0]?.ticketCode ?? "ISSUED";
    setWalkInName("");
    setWalkInEmail("");
    setBoxOfficeNotice(`Pass issued: ${code}`);
    await loadStaffEvents();
  }

  return (
    <div className="min-h-screen pb-14">
      <PartnerHeader surfaceLabel="Staff & Box-Office Scanner" />
      <main className="mx-auto max-w-5xl space-y-6 px-3 py-6 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <span className="inline-block rounded-full bg-[#111319] px-3 py-1 text-[11px] font-bold text-white">
              Staff & Box-Office Check-In
            </span>
            <h1 className="mt-1 text-2xl font-extrabold text-[#111319]">
              Gate Verification & Offline Sync
            </h1>
          </div>
          {events.length > 0 ? (
            <select
              value={selectedEventId}
              onChange={(e) => setSelectedEventId(e.target.value)}
              className="rounded-xl border border-[#e4e6f0] bg-white px-3 py-2 text-xs font-bold"
            >
              {events.map((evt) => (
                <option key={evt.id} value={evt.id}>
                  {evt.title}
                </option>
              ))}
            </select>
          ) : null}
        </div>

        {loading ? (
          <div className="rounded-2xl border border-[#e4e6f0] bg-white p-8 text-sm text-[#5e6473]">
            Loading assigned events...
          </div>
        ) : error ? (
          <div className="rounded-3xl border border-[#dc2626] bg-white p-6">
            <h2 className="text-base font-extrabold text-[#dc2626]">Protected Staff Console</h2>
            <p className="mt-1 text-sm text-[#5e6473]">{error}</p>
            <Link prefetch={false} href="/account" className="mt-4 inline-block rounded-xl bg-[#5b3df5] px-4 py-2 text-xs font-bold text-white">
              Sign in as Assigned Gate Staff →
            </Link>
          </div>
        ) : (
          <div className="grid gap-6 lg:grid-cols-12">
            {selectedEventId && attendanceByEvent[selectedEventId] ? (
              <section
                className="grid gap-3 sm:grid-cols-4 lg:col-span-12"
                data-testid="staff-attendance-summary"
              >
                <div className="rounded-2xl border border-[#e4e6f0] bg-white p-4">
                  <div className="text-[11px] font-bold uppercase text-[#5e6473]">Checked-In Tickets</div>
                  <div className="mt-1 text-2xl font-extrabold text-emerald-700">
                    {attendanceByEvent[selectedEventId].checkedInTickets} / {attendanceByEvent[selectedEventId].totalTickets}
                  </div>
                </div>
                <div className="rounded-2xl border border-[#e4e6f0] bg-white p-4">
                  <div className="text-[11px] font-bold uppercase text-[#5e6473]">Checked-In RSVPs</div>
                  <div className="mt-1 text-2xl font-extrabold text-[#5b3df5]">
                    {attendanceByEvent[selectedEventId].checkedInRsvps} / {attendanceByEvent[selectedEventId].confirmedRsvps}
                  </div>
                </div>
                <div className="rounded-2xl border border-[#e4e6f0] bg-white p-4">
                  <div className="text-[11px] font-bold uppercase text-[#5e6473]">Remaining To Enter</div>
                  <div className="mt-1 text-2xl font-extrabold text-[#111322]">
                    {attendanceByEvent[selectedEventId].remainingToCheckIn}
                  </div>
                </div>
                <div className="rounded-2xl border border-[#e4e6f0] bg-white p-4">
                  <div className="text-[11px] font-bold uppercase text-[#5e6473]">Recent Gate Logs</div>
                  <div className="mt-1 text-2xl font-extrabold text-[#111322]">
                    {recentScans.length}
                  </div>
                </div>
              </section>
            ) : null}

            <section className="space-y-4 rounded-2xl border border-[#e4e6f0] bg-white p-5 lg:col-span-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-extrabold text-[#111319]">Camera & Manual Gate Scanner</h2>
                <label className="flex items-center gap-2 text-xs font-bold text-[#5e6473]">
                  <input
                    type="checkbox"
                    checked={offlineMode}
                    onChange={(e) => setOfflineMode(e.target.checked)}
                  />
                  Offline Queue Mode
                </label>
              </div>

              <div className="space-y-2 rounded-2xl border border-[#e4e6f0] bg-[#f7f6fc] p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[#111322]">Live Camera QR Reader</span>
                  <button
                    type="button"
                    onClick={() => (cameraActive ? stopCameraScanner() : void startCameraScanner())}
                    data-testid="toggle-camera-scanner"
                    className={`rounded-xl px-4 py-2 text-xs font-bold text-white ${
                      cameraActive ? "bg-rose-600 hover:bg-rose-700" : "bg-[#111322] hover:bg-[#5b3df5]"
                    }`}
                  >
                    {cameraActive ? "Stop Camera" : "Start Camera QR Scanner"}
                  </button>
                </div>
                {cameraError ? (
                  <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                    {cameraError}
                  </p>
                ) : null}
                <div className={cameraActive ? "relative overflow-hidden rounded-xl bg-black" : "hidden"}>
                  <video ref={videoRef} playsInline muted className="aspect-video w-full object-cover" />
                  <canvas ref={canvasRef} className="hidden" />
                </div>
              </div>

              <form onSubmit={handleScanSubmit} className="space-y-3">
                <input
                  type="text"
                  required
                  value={ticketInput}
                  onChange={(e) => setTicketInput(e.target.value)}
                  placeholder="Enter NLZ-TKT-..., NLZ-RSVP-..., or signed NLZ1... QR token"
                  data-testid="staff-scan-input"
                  className="w-full rounded-xl border border-[#e4e6f0] px-3.5 py-2.5 font-mono text-sm"
                />
                <button
                  type="submit"
                  data-testid="staff-scan-submit"
                  className="w-full rounded-xl bg-[#5b3df5] py-3.5 text-sm font-extrabold text-white"
                >
                  {offlineMode ? "Queue Offline Scan" : "Verify & Check In"}
                </button>
              </form>

              {lastOutcome ? (
                <div
                  data-testid="staff-scan-outcome"
                  className={`rounded-2xl border-2 p-5 text-sm shadow-sm ${
                    lastOutcome.valid
                      ? "border-[#16a34a] bg-[#dcfce7] text-[#14532d]"
                      : "border-[#dc2626] bg-[#fee2e2] text-[#7f1d1d]"
                  }`}
                >
                  <div className="text-lg font-extrabold tracking-tight">{lastOutcome.result}</div>
                  <div className="mt-1 font-medium">{lastOutcome.message}</div>
                </div>
              ) : null}

              {syncConflicts.length > 0 ? (
                <div className="space-y-1.5 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-900">
                  <div className="font-bold">Offline Sync Conflict Report ({syncConflicts.length})</div>
                  {syncConflicts.map((c, idx) => (
                    <div key={idx} className="flex justify-between gap-2">
                      <span className="font-mono font-semibold">{c.ticketCode ?? "PASS"}</span>
                      <span>{c.result}: {c.message}</span>
                    </div>
                  ))}
                </div>
              ) : null}

              {offlineQueue.length > 0 ? (
                <div className="rounded-xl border border-[#d97706] bg-[#fef3c7] p-3 text-xs">
                  <div className="flex items-center justify-between font-bold text-[#92400e]">
                    <span>Offline Queue ({offlineQueue.length})</span>
                    <button
                      type="button"
                      onClick={() => void handleSyncQueue()}
                      className="rounded-lg bg-[#111319] px-3 py-1 text-white"
                    >
                      Sync Now
                    </button>
                  </div>
                </div>
              ) : null}
            </section>

            <section className="space-y-4 rounded-2xl border border-[#e4e6f0] bg-white p-5 lg:col-span-6">
              <h2 className="text-base font-extrabold text-[#111319]">Manual Attendee & Ticket Lookup</h2>
              <form onSubmit={handleLookup} className="flex gap-2">
                <input
                  type="text"
                  value={lookupQuery}
                  onChange={(e) => setLookupQuery(e.target.value)}
                  placeholder="Search name, email, or NLZ-TKT-..."
                  className="min-w-0 flex-1 rounded-xl border border-[#e4e6f0] px-3 py-2 text-xs"
                />
                <button type="submit" className="rounded-xl bg-[#111319] px-4 py-2 text-xs font-bold text-white">
                  Lookup
                </button>
              </form>

              <div className="space-y-2 text-xs">
                {lookupResults.map((t) => (
                  <div key={t.id} className="flex items-center justify-between gap-2 rounded-xl bg-[#f6f7fb] px-3 py-2">
                    <div>
                      <div className="font-mono font-bold">{t.ticketCode}</div>
                      <div className="text-[#5e6473]">{t.holderName || t.holderEmail || "Ticket"} · {t.tierName}</div>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="rounded-full bg-white px-2 py-0.5 font-bold">{t.status}</span>
                      {t.status === "VALID" ? (
                        <button
                          type="button"
                          onClick={() => void performScan(t.ticketCode)}
                          className="rounded-lg bg-[#5b3df5] px-2.5 py-1 text-[11px] font-bold text-white"
                        >
                          Check In
                        </button>
                      ) : null}
                    </div>
                  </div>
                ))}
                {lookupRsvps.map((r) => (
                  <div key={r.id} className="flex items-center justify-between gap-2 rounded-xl border border-indigo-100 bg-[#efeafe]/50 px-3 py-2">
                    <div>
                      <div className="font-mono font-bold">{r.passCode}</div>
                      <div className="text-[#5e6473]">
                        RSVP ({r.guestCount} {r.guestCount === 1 ? "guest" : "guests"}) · {r.phone}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="rounded-full bg-white px-2 py-0.5 font-bold">{r.status}</span>
                      {r.status === "CONFIRMED" ? (
                        <button
                          type="button"
                          onClick={() => void performScan(r.passCode)}
                          className="rounded-lg bg-[#5b3df5] px-2.5 py-1 text-[11px] font-bold text-white"
                        >
                          Check In
                        </button>
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>

              <h3 className="pt-2 text-xs font-extrabold uppercase text-[#5e6473]">Recent Gate Scans</h3>
              <div className="space-y-1.5 text-xs">
                {recentScans.slice(0, 8).map((s) => (
                  <div key={s.id} className="flex items-center justify-between rounded-lg border border-[#e4e6f0] px-3 py-1.5">
                    <span className="font-mono">{s.ticketCode}</span>
                    <span className={s.result === "VALID" ? "font-bold text-[#16a34a]" : "font-bold text-[#dc2626]"}>
                      {s.result}
                    </span>
                  </div>
                ))}
              </div>
            </section>

            {canBoxOfficeSell ? (
              <section className="space-y-3 rounded-2xl border border-[#e4e6f0] bg-white p-5 lg:col-span-12">
                <h2 className="text-base font-extrabold text-[#111319]">Box-Office Walk-In & Cash Pass Issuance</h2>
                {boxOfficeNotice ? (
                  <div className="rounded-xl bg-[#efeafe] px-3 py-2 text-xs font-bold text-[#5b3df5]">
                    {boxOfficeNotice}
                  </div>
                ) : null}
                <form onSubmit={handleBoxOfficeIssue} className="grid gap-3 sm:grid-cols-5">
                  <input
                    type="text"
                    required
                    value={walkInName}
                    onChange={(e) => setWalkInName(e.target.value)}
                    placeholder="Guest full name"
                    className="rounded-xl border border-[#e4e6f0] px-3 py-2 text-xs"
                  />
                  <input
                    type="email"
                    required
                    value={walkInEmail}
                    onChange={(e) => setWalkInEmail(e.target.value)}
                    placeholder="guest@example.com"
                    className="rounded-xl border border-[#e4e6f0] px-3 py-2 text-xs"
                  />
                  <select
                    value={walkInTierId || events.find((ev) => ev.id === selectedEventId)?.tiers?.[0]?.id || ""}
                    onChange={(e) => setWalkInTierId(e.target.value)}
                    className="rounded-xl border border-[#e4e6f0] bg-white px-3 py-2 text-xs font-bold"
                  >
                    {(events.find((ev) => ev.id === selectedEventId)?.tiers ?? []).map((t) => (
                      <option key={t.id} value={t.id}>{t.name}</option>
                    ))}
                  </select>
                  <select
                    value={walkInType}
                    onChange={(e) => setWalkInType(e.target.value as "WALK_IN_CASH" | "VIP" | "COMPLIMENTARY")}
                    className="rounded-xl border border-[#e4e6f0] bg-white px-3 py-2 text-xs font-bold"
                  >
                    <option value="WALK_IN_CASH">Walk-In (Cash)</option>
                    <option value="VIP">VIP Pass</option>
                    <option value="COMPLIMENTARY">Complimentary</option>
                  </select>
                  <button type="submit" className="rounded-xl bg-[#5b3df5] px-4 py-2 text-xs font-extrabold text-white">
                    Issue Pass
                  </button>
                </form>
              </section>
            ) : null}
          </div>
        )}
      </main>
    </div>
  );
}
