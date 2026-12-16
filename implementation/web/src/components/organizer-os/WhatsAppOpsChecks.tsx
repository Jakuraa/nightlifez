"use client";

/** WhatsApp checkout / PDF pass delivery health (see src/lib/waCommerce/opsChecks.ts). */
export interface WhatsAppOpsChecksData {
  status: "OK" | "WARN" | "CRITICAL";
  generatedAt?: string;
  flags?: { checkoutAutomation: boolean; passDelivery: boolean };
  checks?: Array<{ key: string; label: string; status: "OK" | "WARN" | "CRITICAL"; count: number; detail: string; samples: string[] }>;
  error?: string;
}

const tone = {
  OK: "bg-[#dcfce7] text-[#16a34a]",
  WARN: "bg-[#fef3c7] text-[#b45309]",
  CRITICAL: "bg-[#fee2e2] text-[#dc2626]"
} as const;

export function WhatsAppOpsChecks({ data }: { data: WhatsAppOpsChecksData | null }) {
  if (!data) return null;
  return (
    <div className="mt-3 rounded-xl border border-[#e4e6f0] p-3 text-xs" data-testid="whatsapp-ops-checks">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-extrabold text-[#111319]">WhatsApp checkout &amp; pass delivery</span>
        <span className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${tone[data.status]}`}>{data.status}</span>
      </div>
      {data.flags ? (
        <p className="mt-1 text-[#5e6473]">
          Checkout automation {data.flags.checkoutAutomation ? "ON" : "OFF"} · PDF pass delivery {data.flags.passDelivery ? "ON" : "OFF"}
        </p>
      ) : null}
      {data.error ? <p className="mt-1 text-[#dc2626]">{data.error}</p> : null}
      <ul className="mt-2 space-y-1.5">
        {(data.checks ?? []).map((c) => (
          <li key={c.key} className="rounded-lg bg-[#f6f7fb] px-3 py-2">
            <div className="flex items-center justify-between gap-2">
              <span className="font-bold text-[#111319]">{c.label}</span>
              <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${tone[c.status]}`}>
                {c.status}
                {c.count > 0 ? ` · ${c.count}` : ""}
              </span>
            </div>
            {c.status !== "OK" ? <div className="mt-0.5 text-[#5e6473]">{c.detail}</div> : null}
            {c.status !== "OK" && c.samples.length > 0 ? (
              <div className="mt-0.5 break-all font-mono text-[10px] text-[#5e6473]">{c.samples.join(" · ")}</div>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}
