"use client";

import { useCallback, useEffect, useState } from "react";
import type { Organization } from "@nightlifez/shared";

interface OrganiserPaymentsPanelProps {
  org: Organization;
  onUpdated: (msg: string) => Promise<void>;
}

export function OrganiserPaymentsPanel({ org, onUpdated }: OrganiserPaymentsPanelProps) {
  const [upiEnabled, setUpiEnabled] = useState(false);
  const [upiId, setUpiId] = useState("");
  const [payeeDisplayName, setPayeeDisplayName] = useState(org.name);
  const [paymentInstructions, setPaymentInstructions] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const profRes = await fetch(`/api/organiser/organizations/${encodeURIComponent(org.id)}/payment-profile`);
      const profJson = await profRes.json();
      if (profRes.ok && profJson.profile) {
        setUpiEnabled(Boolean(profJson.profile.upiEnabled));
        setUpiId(profJson.profile.upiId ?? "");
        setPayeeDisplayName(profJson.profile.payeeDisplayName ?? org.name);
        setPaymentInstructions(profJson.profile.paymentInstructions ?? "");
      } else if (!profRes.ok) {
        setError(profJson?.error ?? "Unable to load payment settings");
      }
    } finally {
      setLoading(false);
    }
  }, [org.id, org.name]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/organiser/organizations/${encodeURIComponent(org.id)}/payment-profile`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          upiEnabled,
          upiId: upiId.trim() || null,
          payeeDisplayName: payeeDisplayName.trim() || null,
          paymentInstructions: paymentInstructions.trim() || null
        })
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json?.error ?? "Could not save payment settings");
        return;
      }
      await onUpdated("Organiser Direct UPI settings saved.");
      await loadData();
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="space-y-6">
      <div className="rounded-2xl border border-[#e4e6f0] bg-white p-5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="text-base font-extrabold text-[#111319]">
              Direct-to-Organiser UPI Settings ({org.name})
            </h2>
            <p className="mt-1 text-xs text-[#5e6473]">
              Attendees pay your UPI ID directly. nightlifez never collects, holds, or pools your funds. Live gateway collection remains disabled.
            </p>
          </div>
          <span
            className={`rounded-full px-3 py-1 text-[11px] font-extrabold ${
              upiEnabled ? "bg-[#dcfce7] text-[#059669]" : "bg-[#f6f7fb] text-[#5e6473]"
            }`}
          >
            {upiEnabled ? "Direct UPI Enabled" : "Sandbox Only"}
          </span>
        </div>

        {error ? (
          <p className="mt-3 rounded-xl bg-[#fee2e2] px-3 py-2 text-xs font-bold text-[#dc2626]">{error}</p>
        ) : null}

        {loading ? (
          <div className="mt-4 rounded-xl bg-[#f6f7fb] p-4 text-xs text-[#5e6473]">
            Loading payment settings...
          </div>
        ) : (
        <form onSubmit={handleSaveSettings} className="mt-4 grid gap-3 sm:grid-cols-2">
          <label className="flex items-center gap-2 text-xs font-bold text-[#111319] sm:col-span-2">
            <input
              type="checkbox"
              checked={upiEnabled}
              onChange={(e) => setUpiEnabled(e.target.checked)}
            />
            Enable Direct UPI Payments at Checkout
          </label>
          <label className="block text-xs font-bold text-[#5e6473]">
            UPI ID (VPA)
            <input
              type="text"
              value={upiId}
              onChange={(e) => setUpiId(e.target.value)}
              placeholder="organiser@okicici"
              className="mt-1 w-full rounded-xl border border-[#e4e6f0] px-3 py-2 text-xs text-[#111319]"
            />
          </label>
          <label className="block text-xs font-bold text-[#5e6473]">
            Payee Display Name
            <input
              type="text"
              value={payeeDisplayName}
              onChange={(e) => setPayeeDisplayName(e.target.value)}
              placeholder={org.name}
              className="mt-1 w-full rounded-xl border border-[#e4e6f0] px-3 py-2 text-xs text-[#111319]"
            />
          </label>
          <label className="block text-xs font-bold text-[#5e6473] sm:col-span-2">
            Payment Instructions for Attendees
            <textarea
              rows={2}
              value={paymentInstructions}
              onChange={(e) => setPaymentInstructions(e.target.value)}
              placeholder="Include your booking reference in the UPI note. Passes issue after we verify receipt."
              className="mt-1 w-full rounded-xl border border-[#e4e6f0] px-3 py-2 text-xs text-[#111319]"
            />
          </label>
          <div className="sm:col-span-2">
            <button
              type="submit"
              disabled={saving}
              className="rounded-xl bg-[#5b3df5] px-5 py-2.5 text-xs font-extrabold text-white disabled:opacity-60"
            >
              {saving ? "Saving..." : "Save Payment Settings"}
            </button>
          </div>
        </form>
        )}
      </div>

    </section>
  );
}
