"use client";

import QRCode from "qrcode";
import { useEffect, useState } from "react";

interface TicketQRCodeProps {
  payload: string;
  code: string;
  alt?: string;
  size?: number;
  compact?: boolean;
  downloadFileName?: string;
  instructions?: string;
  testId?: string;
}

export function TicketQRCode({
  payload,
  code,
  alt,
  size = 220,
  compact = false,
  downloadFileName,
  instructions,
  testId
}: TicketQRCodeProps) {
  const [dataUrl, setDataUrl] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    QRCode.toDataURL(payload, { width: Math.max(size, 220), margin: 2, errorCorrectionLevel: "M" })
      .then((url) => {
        if (!cancelled) setDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setDataUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [payload, size]);

  function handleDownload() {
    if (!dataUrl) return;
    const a = document.createElement("a");
    a.href = dataUrl;
    a.download = downloadFileName ?? `nightlifez-pass-${code}.png`;
    a.click();
  }

  const imgDim = compact ? 88 : size;

  return (
    <div className={`flex flex-col items-center ${compact ? "gap-1.5" : "gap-3"}`}>
      <div
        className={`inline-flex items-center justify-center rounded-2xl border border-[#e5e3f1] bg-white ${
          compact ? "p-2" : "p-3.5 shadow-xs"
        }`}
      >
        {dataUrl ? (
          <img
            src={dataUrl}
            alt={alt ?? `QR code for ${code}`}
            width={imgDim}
            height={imgDim}
            style={{ width: imgDim, height: imgDim }}
            className="rounded-lg"
            data-testid={testId}
          />
        ) : (
          <div
            style={{ width: imgDim, height: imgDim }}
            className="flex items-center justify-center rounded-lg bg-[#f3f2fa] text-xs font-medium text-[#555c6e]"
          >
            Generating QR…
          </div>
        )}
      </div>

      <div className="text-center">
        <p
          className={`font-mono font-bold tracking-wider text-[#111319] ${
            compact ? "text-[11px]" : "text-sm"
          }`}
          data-testid={testId === "ticket-qr" ? "ticket-code" : undefined}
        >
          {code}
        </p>
        {instructions && !compact ? (
          <p className="mt-1 max-w-[260px] text-xs text-[#555c6e]">{instructions}</p>
        ) : null}
      </div>

      {dataUrl && !compact ? (
        <button
          type="button"
          onClick={handleDownload}
          data-testid={`download-pass-${code}`}
          className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-full border border-[#e5e3f1] bg-[#f7f6fc] px-4 text-xs font-bold text-[#5b3df5] transition hover:border-[#5b3df5] hover:bg-[#efeafe]"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
            <polyline points="7 10 12 15 17 10" />
            <line x1="12" y1="15" x2="12" y2="3" />
          </svg>
          Download QR Pass
        </button>
      ) : null}
    </div>
  );
}
