"use client";

import QRCode from "qrcode";
import { useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode, type Ref } from "react";

/** One per screen. Full width, 56px tall. */
export function PrimaryButton({
  children,
  className = "",
  ref,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { children: ReactNode; ref?: Ref<HTMLButtonElement> }) {
  return (
    <button
      type="button"
      ref={ref}
      data-primary="true"
      {...rest}
      className={`min-h-14 w-full rounded-2xl bg-[#5b3df5] px-5 text-base font-extrabold text-white transition hover:bg-[#4328d6] disabled:cursor-not-allowed disabled:bg-[#cbd5e1] ${className}`}
    >
      {children}
    </button>
  );
}

/** Secondary actions: outlined, still >= 44px. */
export function SecondaryButton({
  children,
  className = "",
  ref,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { children: ReactNode; ref?: Ref<HTMLButtonElement> }) {
  return (
    <button
      type="button"
      ref={ref}
      {...rest}
      className={`min-h-11 rounded-xl border border-[#d6d9e4] bg-white px-4 text-sm font-bold text-[#111319] transition hover:border-[#5b3df5] disabled:opacity-50 ${className}`}
    >
      {children}
    </button>
  );
}

export function ScreenCard({ children, testId }: { children: ReactNode; testId?: string }) {
  return (
    <section
      className="mx-auto w-full max-w-md space-y-5 rounded-3xl border border-[#e4e6f0] bg-white p-5 shadow-sm sm:p-6"
      data-testid={testId}
    >
      {children}
    </section>
  );
}

/**
 * Copies text. Tries the async Clipboard API, and also the synchronous legacy path so
 * the copy still lands inside the tap gesture in in-app browsers that block the API.
 */
export function copyText(value: string): boolean {
  let ok = false;
  try {
    const ta = document.createElement("textarea");
    ta.value = value;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    ok = document.execCommand("copy");
    document.body.removeChild(ta);
  } catch {
    ok = false;
  }
  try {
    void navigator.clipboard?.writeText(value).catch(() => {});
    ok = ok || Boolean(navigator.clipboard?.writeText);
  } catch {
    // ignore
  }
  return ok;
}

/** A value with a Copy button that confirms for two seconds. */
export function CopyRow({ label, value, display, testId }: { label: string; value: string; display?: string; testId: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex items-center justify-between gap-3 rounded-2xl bg-[#f6f7fb] px-4 py-3">
      <div className="min-w-0">
        <p className="text-xs font-semibold text-[#5e6473]">{label}</p>
        <p className="break-all font-mono text-base font-extrabold text-[#111319]" data-testid={`${testId}-value`}>
          {display ?? value}
        </p>
      </div>
      <SecondaryButton
        data-testid={`${testId}-copy`}
        aria-label={`Copy ${label}`}
        onClick={() => {
          copyText(value);
          setCopied(true);
          window.setTimeout(() => setCopied(false), 2000);
        }}
      >
        {copied ? "Copied" : "Copy"}
      </SecondaryButton>
    </div>
  );
}

export function QrImage({ payload, size, alt, testId }: { payload: string; size: number; alt: string; testId: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    QRCode.toDataURL(payload, { width: size * 2, margin: 1, errorCorrectionLevel: "M" })
      .then((u) => live && setUrl(u))
      .catch(() => live && setUrl(null));
    return () => {
      live = false;
    };
  }, [payload, size]);
  if (!url) return <div style={{ width: size, height: size }} className="animate-pulse rounded-xl bg-[#f6f7fb]" />;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={url} alt={alt} width={size} height={size} className="rounded-xl" data-testid={testId} />;
}

/** mm:ss until `iso`, ticking every second and recalculating on tab wake. Calls onDone once at zero. */
export function useCountdown(iso: string | null, onDone?: () => void): number | null {
  const [left, setLeft] = useState<number | null>(() =>
    iso ? Math.max(0, Math.floor((Date.parse(iso) - Date.now()) / 1000)) : null
  );
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;

  useEffect(() => {
    if (!iso) {
      setLeft(null);
      return;
    }
    let fired = false;
    const tick = () => {
      const targetMs = Date.parse(iso);
      const s = Number.isNaN(targetMs) ? 0 : Math.max(0, Math.floor((targetMs - Date.now()) / 1000));
      setLeft(s);
      if (s === 0 && !fired) {
        fired = true;
        onDoneRef.current?.();
      }
    };
    tick();
    const t = window.setInterval(tick, 1000);
    const onWake = () => {
      if (document.visibilityState === "visible") tick();
    };
    document.addEventListener("visibilitychange", onWake);
    window.addEventListener("focus", tick);
    window.addEventListener("pageshow", tick);
    return () => {
      window.clearInterval(t);
      document.removeEventListener("visibilitychange", onWake);
      window.removeEventListener("focus", tick);
      window.removeEventListener("pageshow", tick);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [iso]);
  return left;
}

export function formatClock(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}
