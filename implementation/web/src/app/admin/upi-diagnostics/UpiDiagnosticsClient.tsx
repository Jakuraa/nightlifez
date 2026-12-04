"use client";

import QRCode from "qrcode";
import { useEffect, useMemo, useState } from "react";
import type { UpiAppTarget, UpiDiagnosticReport, UpiDiagnosticVariant } from "@nightlifez/shared";

interface DiagnosticsOrganisation {
  id: string;
  name: string;
  upiEnabled: boolean;
  maskedVpa: string | null;
  payeeDisplayName: string | null;
}

interface DiagnosticsResult {
  environment: string;
  organizationId: string;
  beneficiarySource: "ORGANISER_PROFILE" | "MANUAL_OVERRIDE";
  report: UpiDiagnosticReport;
}

const APP_LABELS: Record<UpiAppTarget, string> = {
  GENERIC: "Generic intent (upi://pay)",
  GOOGLE_PAY: "Google Pay (tez://upi/pay)",
  PHONEPE: "PhonePe (phonepe://pay)",
  PAYTM: "Paytm (paytmmp://pay)"
};

const METHODS = [
  { id: "INTENT_GENERIC", label: "Tap generic intent" },
  { id: "INTENT_GPAY", label: "Tap Google Pay link" },
  { id: "INTENT_PHONEPE", label: "Tap PhonePe link" },
  { id: "INTENT_PAYTM", label: "Tap Paytm link" },
  { id: "QR_LIVE_SCAN", label: "Scan QR live (second device)" },
  { id: "QR_GALLERY", label: "Upload QR image (share & pay)" }
] as const;

const OUTCOMES = [
  "Not tested",
  "Success: money credited",
  "Declined: bank limit",
  "Declined: other error",
  "App did not open",
  "Abandoned before PIN"
] as const;

const CHECK_LABELS: Record<keyof UpiDiagnosticVariant["checks"], string> = {
  payeeVpaMatches: "Payee VPA",
  payeeNameMatches: "Payee name",
  amountExact: "Exact amount",
  currencyInr: "Currency INR",
  noteMatches: "Transaction note",
  exactParamSet: "Exact parameter set (nothing added)",
  noMerchantOnlyParams: "No tr / mc / sign / merchant params",
  canonicalEncoding: "Canonical URL encoding",
  qrMatchesUri: "QR payload == URI",
  appLinksShareQuery: "App schemes share identical query"
};

function VariantCard({
  variant,
  outcomes,
  onOutcome
}: {
  variant: UpiDiagnosticVariant;
  outcomes: Record<string, string>;
  onOutcome: (method: string, outcome: string) => void;
}) {
  const [qr, setQr] = useState<string | null>(null);
  const [showQr, setShowQr] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);

  useEffect(() => {
    if (!showQr) return;
    let cancelled = false;
    // Same QR options as the production checkout (BookingFlow).
    QRCode.toDataURL(variant.qrPayload, { width: 224, margin: 2, errorCorrectionLevel: "M" })
      .then((url) => !cancelled && setQr(url))
      .catch(() => !cancelled && setQr(null));
    return () => {
      cancelled = true;
    };
  }, [showQr, variant.qrPayload]);

  async function copy(value: string, key: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(key);
      setTimeout(() => setCopied(null), 1500);
    } catch {
      setCopied(null);
    }
  }

  return (
    <section
      className="rounded-2xl border border-[#e4e6f0] bg-white p-4 shadow-sm"
      data-testid={`upi-diag-variant-${variant.id}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-extrabold text-[#111319]">{variant.label}</h2>
        <span
          className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
            variant.allChecksPass ? "bg-[#dcfce7] text-[#166534]" : "bg-red-100 text-red-800"
          }`}
        >
          {variant.allChecksPass ? "Payload verified" : "Payload check FAILED"}
        </span>
      </div>
      <p className="mt-1 text-xs text-[#5e6473]">{variant.description}</p>

      <p className="mt-3 break-all rounded-lg bg-[#f6f7fb] p-2 font-mono text-[11px] text-[#111319]">
        {variant.maskedUri}
      </p>

      <table className="mt-3 w-full text-left text-xs">
        <thead>
          <tr className="text-[#5e6473]">
            <th className="py-1 pr-2 font-semibold">Param</th>
            <th className="py-1 font-semibold">Decoded value</th>
          </tr>
        </thead>
        <tbody>
          {variant.paramKeys.map((key) => (
            <tr key={key} className="border-t border-[#eef0f6]">
              <td className="py-1 pr-2 font-mono font-bold">{key}</td>
              <td className="py-1 font-mono">{key === "pa" ? "(masked above)" : variant.decoded[key]}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {variant.diffFromProduction.length > 0 ? (
        <p className="mt-2 text-[11px] text-[#92400e]">
          Differs from production only in:{" "}
          {variant.diffFromProduction
            .map((d) => `${d.key} (${d.variant ?? "absent"} vs ${d.production ?? "absent"})`)
            .join("; ")}
        </p>
      ) : null}

      <ul className="mt-3 grid grid-cols-1 gap-1 text-[11px] sm:grid-cols-2">
        {(Object.keys(CHECK_LABELS) as (keyof UpiDiagnosticVariant["checks"])[]).map((k) => (
          <li key={k} className={variant.checks[k] ? "text-[#166534]" : "font-bold text-red-700"}>
            {variant.checks[k] ? "✓" : "✗"} {CHECK_LABELS[k]}
          </li>
        ))}
      </ul>

      <div className="mt-4 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => void copy(variant.uri, "uri")}
          className="rounded-lg border border-[#d0d4e4] bg-white px-3 py-1.5 text-xs font-bold"
          data-testid={`upi-diag-copy-${variant.id}`}
        >
          {copied === "uri" ? "Copied!" : "Copy URI"}
        </button>
        <button
          type="button"
          onClick={() => setShowQr((v) => !v)}
          className="rounded-lg border border-[#d0d4e4] bg-white px-3 py-1.5 text-xs font-bold"
          data-testid={`upi-diag-qr-toggle-${variant.id}`}
        >
          {showQr ? "Hide QR" : "Show QR"}
        </button>
      </div>

      {showQr ? (
        <div className="mt-3 inline-block rounded-xl border border-[#e4e6f0] bg-white p-2">
          {qr ? (
            <img src={qr} alt={`UPI QR for ${variant.label}`} className="h-56 w-56" />
          ) : (
            <div className="flex h-56 w-56 items-center justify-center text-xs text-[#5e6473]">Generating QR…</div>
          )}
        </div>
      ) : null}

      <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
        {(Object.keys(APP_LABELS) as UpiAppTarget[]).map((app) => (
          <a
            key={app}
            href={variant.appLinks[app]}
            className="rounded-xl bg-[#111319] px-3 py-2.5 text-center text-xs font-bold text-white"
            data-testid={`upi-diag-link-${variant.id}-${app}`}
          >
            {APP_LABELS[app]}
          </a>
        ))}
      </div>

      <div className="mt-4 rounded-xl border border-[#eef0f6] p-3">
        <h3 className="text-[11px] font-extrabold uppercase tracking-wide text-[#5e6473]">Record real-device outcome</h3>
        <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
          {METHODS.map((m) => (
            <label key={m.id} className="flex flex-col text-[11px]">
              <span className="font-semibold">{m.label}</span>
              <select
                value={outcomes[m.id] ?? OUTCOMES[0]}
                onChange={(e) => onOutcome(m.id, e.target.value)}
                className="mt-0.5 rounded-lg border border-[#d0d4e4] px-2 py-1"
              >
                {OUTCOMES.map((o) => (
                  <option key={o}>{o}</option>
                ))}
              </select>
            </label>
          ))}
        </div>
      </div>
    </section>
  );
}

export function UpiDiagnosticsClient() {
  const [orgs, setOrgs] = useState<DiagnosticsOrganisation[]>([]);
  const [environment, setEnvironment] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [orgId, setOrgId] = useState("");
  const [amount, setAmount] = useState("");
  const [overrideVpa, setOverrideVpa] = useState("");
  const [overrideName, setOverrideName] = useState("");
  const [result, setResult] = useState<DiagnosticsResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [outcomes, setOutcomes] = useState<Record<string, Record<string, string>>>({});
  const [manualOutcome, setManualOutcome] = useState<string>(OUTCOMES[0]);
  const [payerApp, setPayerApp] = useState("");
  const [device, setDevice] = useState("");
  const [copiedResults, setCopiedResults] = useState(false);

  useEffect(() => {
    fetch("/api/admin/upi-diagnostics", { credentials: "same-origin", cache: "no-store" })
      .then(async (res) => {
        const json = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(json?.error ?? `HTTP ${res.status}`);
        setEnvironment(json.environment);
        setOrgs(json.organisations ?? []);
        const first = (json.organisations ?? []).find((o: DiagnosticsOrganisation) => o.upiEnabled) ?? json.organisations?.[0];
        if (first) setOrgId(first.id);
      })
      .catch((err: unknown) => setLoadError(err instanceof Error ? err.message : "Could not load"));
  }, []);

  const selectedOrg = useMemo(() => orgs.find((o) => o.id === orgId) ?? null, [orgs, orgId]);

  async function generate(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setResult(null);
    setOutcomes({});
    setManualOutcome(OUTCOMES[0]);
    try {
      const res = await fetch("/api/admin/upi-diagnostics", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          organizationId: orgId,
          amountInr: Number(amount),
          upiId: overrideVpa.trim() || null,
          payeeName: overrideName.trim() || null
        })
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.error ?? `HTTP ${res.status}`);
      setResult(json as DiagnosticsResult);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Generation failed");
    } finally {
      setBusy(false);
    }
  }

  function resultsMarkdown(): string {
    if (!result) return "";
    const r = result.report;
    const lines = [
      `### UPI intent-vs-manual test · ${r.referenceCode}`,
      "",
      `- Environment: ${result.environment}`,
      `- Beneficiary: ${r.maskedVpa} (${r.payeeName}), source ${result.beneficiarySource}`,
      `- Amount: ₹${r.amount}`,
      `- Payer app: ${payerApp || "(not recorded)"}; device/OS: ${device || "(not recorded)"}`,
      `- Manual UPI-ID payment (control): ${manualOutcome}`,
      "",
      `| Method | ${r.variants.map((v) => v.id).join(" | ")} |`,
      `|---|${r.variants.map(() => "---").join("|")}|`,
      ...METHODS.map(
        (m) => `| ${m.label} | ${r.variants.map((v) => outcomes[v.id]?.[m.id] ?? OUTCOMES[0]).join(" | ")} |`
      )
    ];
    return lines.join("\n");
  }

  return (
    <main className="mx-auto max-w-5xl px-4 py-6">
      <div className="rounded-2xl border-2 border-[#d97706] bg-[#fffbeb] p-4 text-xs text-[#78350f]" role="note">
        <p className="text-sm font-extrabold">PREVIEW-ONLY UPI DIAGNOSTIC · {environment ?? "…"}</p>
        <p className="mt-1">
          Requests here use a <span className="font-mono font-bold">DIAG-</span> reference. They create no booking, order or
          claim, and a payment made from them never confirms a booking or issues a ticket. Use the same beneficiary, the
          same payer account and the same amount for every attempt, and record each outcome below. Do not declare the
          incident resolved until a generated request completes and the beneficiary account shows the credit.
        </p>
      </div>

      {loadError ? (
        <p className="mt-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800" role="alert">
          {loadError}. Sign in as the organiser owner/admin (or platform super admin) at{" "}
          <a className="underline" href="/account">/account</a> and reload.
        </p>
      ) : null}

      <form onSubmit={generate} className="mt-4 grid grid-cols-1 gap-3 rounded-2xl border border-[#e4e6f0] bg-white p-4 sm:grid-cols-2">
        <label className="flex flex-col text-xs font-semibold">
          Organisation
          <select
            value={orgId}
            onChange={(e) => setOrgId(e.target.value)}
            className="mt-1 rounded-lg border border-[#d0d4e4] px-2 py-2 font-normal"
            required
            data-testid="upi-diag-org"
          >
            {orgs.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name} · {o.maskedVpa ?? "no UPI ID"}
                {o.upiEnabled ? "" : " (UPI disabled)"}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col text-xs font-semibold">
          Exact amount (₹), same for every attempt
          <input
            type="number"
            inputMode="decimal"
            min="1"
            step="0.01"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            className="mt-1 rounded-lg border border-[#d0d4e4] px-2 py-2 font-normal"
            placeholder="e.g. 10.00"
            required
            data-testid="upi-diag-amount"
          />
        </label>
        <label className="flex flex-col text-xs font-semibold">
          Beneficiary UPI ID override (optional)
          <input
            value={overrideVpa}
            onChange={(e) => setOverrideVpa(e.target.value)}
            className="mt-1 rounded-lg border border-[#d0d4e4] px-2 py-2 font-mono font-normal"
            placeholder={selectedOrg?.maskedVpa ?? "name@bank"}
            autoComplete="off"
          />
        </label>
        <label className="flex flex-col text-xs font-semibold">
          Payee name override (optional)
          <input
            value={overrideName}
            onChange={(e) => setOverrideName(e.target.value)}
            className="mt-1 rounded-lg border border-[#d0d4e4] px-2 py-2 font-normal"
            placeholder={selectedOrg?.payeeDisplayName ?? "Registered beneficiary name"}
            autoComplete="off"
          />
        </label>
        <p className="text-[11px] text-[#5e6473] sm:col-span-2">
          Leave the overrides empty to use the organisation&apos;s saved payment profile. Use them only if the Preview database
          does not hold the real beneficiary that received the successful manual payment.
        </p>
        <button
          type="submit"
          disabled={busy || !orgId}
          className="rounded-xl bg-[#5b3df5] px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50 sm:col-span-2"
          data-testid="upi-diag-generate"
        >
          {busy ? "Generating…" : "Generate variants A / B / C"}
        </button>
        {error ? (
          <p className="rounded-lg border border-red-200 bg-red-50 p-2 text-xs text-red-800 sm:col-span-2" role="alert">
            {error}
          </p>
        ) : null}
      </form>

      {result ? (
        <>
          <div className="mt-4 grid grid-cols-2 gap-3 rounded-2xl bg-[#f6f7fb] p-4 text-xs sm:grid-cols-4" data-testid="upi-diag-summary">
            <div>
              <div className="text-[#5e6473]">Beneficiary VPA (masked)</div>
              <div className="font-mono font-bold">{result.report.maskedVpa}</div>
            </div>
            <div>
              <div className="text-[#5e6473]">Payee name (pn)</div>
              <div className="font-bold">{result.report.payeeName}</div>
            </div>
            <div>
              <div className="text-[#5e6473]">Exact amount (am)</div>
              <div className="font-mono font-bold">₹{result.report.amount}</div>
            </div>
            <div>
              <div className="text-[#5e6473]">Diagnostic ref</div>
              <div className="font-mono font-bold">{result.report.referenceCode}</div>
            </div>
          </div>

          <div className="mt-4 rounded-2xl border border-[#e4e6f0] bg-white p-4 text-xs">
            <h2 className="text-sm font-extrabold">Control: manual UPI-ID payment (known to work)</h2>
            <p className="mt-1 text-[#5e6473]">
              From the same payer account, open the UPI app, choose &quot;Pay to UPI ID&quot;, type the beneficiary UPI ID and
              ₹{result.report.amount}. This uses no NIGHTLIFEZ link.
            </p>
            <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
              <label className="flex flex-col">
                Outcome
                <select value={manualOutcome} onChange={(e) => setManualOutcome(e.target.value)} className="mt-0.5 rounded-lg border border-[#d0d4e4] px-2 py-1">
                  {OUTCOMES.map((o) => (
                    <option key={o}>{o}</option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col">
                Payer app + bank
                <input value={payerApp} onChange={(e) => setPayerApp(e.target.value)} className="mt-0.5 rounded-lg border border-[#d0d4e4] px-2 py-1" placeholder="e.g. GPay · HDFC" />
              </label>
              <label className="flex flex-col">
                Device / OS
                <input value={device} onChange={(e) => setDevice(e.target.value)} className="mt-0.5 rounded-lg border border-[#d0d4e4] px-2 py-1" placeholder="e.g. Pixel 7 · Android 15" />
              </label>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-3">
            {result.report.variants.map((v) => (
              <VariantCard
                key={v.id}
                variant={v}
                outcomes={outcomes[v.id] ?? {}}
                onOutcome={(method, outcome) =>
                  setOutcomes((prev) => ({ ...prev, [v.id]: { ...(prev[v.id] ?? {}), [method]: outcome } }))
                }
              />
            ))}
          </div>

          <div className="mt-4 rounded-2xl border border-[#e4e6f0] bg-white p-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-extrabold">Results (masked, paste into the PR / incident doc)</h2>
              <button
                type="button"
                onClick={() =>
                  void navigator.clipboard.writeText(resultsMarkdown()).then(() => {
                    setCopiedResults(true);
                    setTimeout(() => setCopiedResults(false), 1500);
                  })
                }
                className="rounded-lg border border-[#d0d4e4] px-3 py-1.5 text-xs font-bold"
              >
                {copiedResults ? "Copied!" : "Copy results"}
              </button>
            </div>
            <pre className="mt-2 overflow-x-auto whitespace-pre rounded-lg bg-[#f6f7fb] p-3 text-[11px]">{resultsMarkdown()}</pre>
          </div>
        </>
      ) : null}
    </main>
  );
}
