"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

interface DemoPersona {
  id: string;
  fullName: string;
  phone: string;
  workspaceHint: string;
  role: string;
}

export function DemoModeBanner({ serverDemoMode }: { serverDemoMode: boolean }) {
  const router = useRouter();
  const [demoActive, setDemoActive] = useState(serverDemoMode);
  const [demoReady, setDemoReady] = useState(false);
  const [demoError, setDemoError] = useState<string | null>(null);
  const [personas, setPersonas] = useState<DemoPersona[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!serverDemoMode && typeof window !== "undefined") {
      const host = window.location.hostname.toLowerCase();
      if (
        host === "nightlifez.com" ||
        host === "www.nightlifez.com" ||
        host === "partner.nightlifez.com" ||
        host === "admin.nightlifez.com"
      ) {
        return;
      }
    }
    fetch("/api/demo/status", { cache: "no-store" })
      .then(async (r) => {
        const d = await r.json().catch(() => null);
        return { ok: r.ok, d };
      })
      .then(({ ok, d }) => {
        if (d?.demoMode) {
          setDemoActive(true);
          const verified = Boolean(ok && d.ready && d.isolated && d.personasCount === 7);
          setDemoReady(verified);
          setDemoError(verified ? null : d?.error ?? "Isolated demo database verification is incomplete.");
          if (Array.isArray(d.personas)) {
            setPersonas(d.personas);
            if (d.personas[0]?.id) setSelectedId(d.personas[0].id);
          }
        }
      })
      .catch(() => {
        if (serverDemoMode) {
          setDemoReady(false);
          setDemoError("Could not verify isolated demo environment readiness.");
        }
      });
  }, [serverDemoMode]);

  if (!demoActive) return null;

  if (!demoReady && demoError) {
    return (
      <div
        data-testid="demo-environment-error"
        className="border-b border-[#fca5a5] bg-[#fef2f2] px-3 py-2 text-xs font-bold text-[#991b1b]"
      >
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2">
          <span>DEMO CONFIGURATION BLOCKED: {demoError}</span>
        </div>
      </div>
    );
  }

  if (!demoReady) return null;

  async function handleSwitchPersona(personaId: string) {
    if (!personaId || busy) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await fetch("/api/demo/switch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ personaId })
      });
      const json = await res.json();
      if (!res.ok) {
        setStatusMsg(json?.error ?? "Switch failed");
        return;
      }
      const nextPath = json?.defaultWorkspacePath || "/";
      setStatusMsg(`Switched to ${json?.user?.fullName ?? "demo persona"}`);
      router.push(nextPath);
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function handleResetDemo() {
    if (busy) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await fetch("/api/demo/reset", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scope: "self" })
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        setStatusMsg(j?.error ?? "Reset failed");
        return;
      }
      setStatusMsg("Your practice data was reset.");
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      data-testid="demo-environment-banner"
      className="border-b border-[#fde68a] bg-[#fffbeb] px-3 py-2 text-xs text-[#78350f]"
    >
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-full bg-[#f59e0b] px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider text-white">
            DEMO DATA
          </span>
          <span className="font-semibold">
            Practice environment — simulated payments, no real SMS, WhatsApp, email, or payouts.
          </span>
          {statusMsg ? <span className="font-bold text-[#5b3df5]">{statusMsg}</span> : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {personas.length > 0 ? (
            <>
              <select
                aria-label="Switch demo persona"
                data-testid="demo-persona-select"
                value={selectedId}
                onChange={(e) => setSelectedId(e.target.value)}
                className="rounded-lg border border-[#fcd34d] bg-white px-2.5 py-1 text-xs font-bold text-[#111319]"
              >
                {personas.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.fullName} ({p.role})
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleSwitchPersona(selectedId)}
                data-testid="demo-persona-switch-btn"
                className="rounded-lg bg-[#111319] px-3 py-1 text-xs font-bold text-white disabled:opacity-50"
              >
                Switch Persona
              </button>
            </>
          ) : null}
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleResetDemo()}
            data-testid="demo-reset-btn"
            className="rounded-lg border border-[#d97706] bg-white px-2.5 py-1 text-xs font-bold text-[#92400e] hover:bg-[#fef3c7] disabled:opacity-50"
          >
            Reset My Practice Data
          </button>
        </div>
      </div>
    </div>
  );
}
