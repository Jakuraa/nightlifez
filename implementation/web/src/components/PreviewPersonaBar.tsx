"use client";

import { useEffect, useState } from "react";
import { resetClientSession } from "@/lib/clientSession";

interface PreviewPersona {
  id: string;
  fullName: string;
  roles: string[];
}

/**
 * Safe, preview-only persona switcher for owner manual QA on nightlifez-web-preview / beta.
 * Server endpoint returns 404 outside NIGHTLIFEZ_ENV=preview, so this renders NOTHING in production.
 */
export function PreviewPersonaBar() {
  const [personas, setPersonas] = useState<PreviewPersona[]>([]);
  const [selected, setSelected] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/preview/session", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.enabled && Array.isArray(d.personas)) {
          setPersonas(d.personas as PreviewPersona[]);
          setSelected(d.personas[0]?.id ?? "");
        }
      })
      .catch(() => {});
  }, []);

  if (personas.length === 0) return null;

  async function switchTo() {
    if (!selected) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch("/api/preview/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ personaId: selected })
      });
      if (res.ok) {
        resetClientSession();
        setNotice("Signed in — reloading...");
        window.location.reload();
      } else {
        setNotice("Could not switch persona.");
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      data-testid="preview-persona-bar"
      className="flex flex-wrap items-center justify-between gap-2 bg-[#101018] px-3 py-1.5 text-[11px] text-white sm:px-6"
    >
      <div className="flex items-center gap-2">
        <span className="rounded-full bg-[#5b3df5] px-2 py-0.5 text-[9px] font-bold uppercase tracking-wide">
          Isolated Preview
        </span>
        <span className="hidden text-white/75 sm:inline">
          No real SMS, WhatsApp, or payments
        </span>
      </div>
      <div className="flex w-full min-w-0 items-center gap-1.5 sm:w-auto">
        <select
          aria-label="Choose preview persona"
          value={selected}
          onChange={(e) => setSelected(e.target.value)}
          className="h-7 min-w-0 flex-1 rounded-lg border border-white/20 bg-white/10 px-2 text-[11px] font-semibold text-white sm:flex-none"
        >
          {personas.map((p) => (
            <option key={p.id} value={p.id} className="text-[#111319]">
              {p.fullName} ({p.roles[0] ?? "attendee"})
            </option>
          ))}
        </select>
        <button
          type="button"
          disabled={busy}
          onClick={() => void switchTo()}
          className="h-7 shrink-0 whitespace-nowrap rounded-lg bg-[#5b3df5] px-2.5 text-[11px] font-bold text-white hover:bg-[#4328d6] disabled:opacity-50"
        >
          {busy ? "..." : "Use Persona"}
        </button>
        {notice ? <span className="shrink-0 text-emerald-300">{notice}</span> : null}
      </div>
    </div>
  );
}
