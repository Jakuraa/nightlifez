"use client";

import { useEffect, useState } from "react";
import {
  buildIntentLaunchUrl,
  fallbackUrlFor,
  UPI_APPS,
  type AppLaunchMethod,
  type CheckoutLaunchMethod,
  type UpiApp
} from "@/lib/upiLaunch";

/**
 * Device lab for opening a UPI app with NO payment data. One button per method per app.
 *
 * L1–L3 are intent:// URLs with S.browser_fallback_url = this page + "#fail-Lx", so a failed
 * launch comes back here instead of the Play Store. L4 is the app's bare scheme, which has no
 * fallback; it is the only reason this file is allowlisted in tests/upi-intent-link-guard.test.ts.
 * No URL here carries pa=, am= or a UPI ID.
 */

const METHODS: AppLaunchMethod[] = ["L1", "L2", "L3", "L4"];
const METHOD_NOTES: Record<AppLaunchMethod, string> = {
  L1: "Launcher intent (MAIN/LAUNCHER) + fallback",
  L2: "upi scheme, no parameters + fallback",
  L3: "Package only + fallback",
  L4: "Bare app scheme (no fallback possible)"
};
const OUTCOMES = ["App opened directly", "Play Store", "Nothing happened", "Error"] as const;
type Outcome = (typeof OUTCOMES)[number];

const LAST_RUN_KEY = "nlz-lab-last-run";
const RESULTS_KEY = "nlz-lab-results";

type Run = { app: UpiApp; method: AppLaunchMethod; url: string; at: string };
type Result = Run & { outcome: Outcome; failReturned: boolean; browser: string; note: string };

function browserLabel(ua: string): string {
  if (/Instagram/i.test(ua)) return "Instagram in-app";
  if (/WhatsApp|WAiOS|; wv\)/i.test(ua)) return /WhatsApp/i.test(ua) ? "WhatsApp in-app" : "Android WebView (in-app)";
  if (/CriOS|Chrome\//i.test(ua)) return "Chrome";
  if (/Safari\//i.test(ua)) return "Safari";
  return "Other";
}

function readJson<T>(store: Storage, key: string, fallback: T): T {
  try {
    const raw = store.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function UpiLaunchLab() {
  const [ua, setUa] = useState("");
  const [lastRun, setLastRun] = useState<Run | null>(null);
  const [failTag, setFailTag] = useState<string | null>(null);
  const [results, setResults] = useState<Result[]>([]);
  const [outcome, setOutcome] = useState<Outcome>(OUTCOMES[0]);
  const [note, setNote] = useState("");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setUa(navigator.userAgent);
    setLastRun(readJson<Run | null>(sessionStorage, LAST_RUN_KEY, null));
    setResults(readJson<Result[]>(localStorage, RESULTS_KEY, []));
    const readHash = () => {
      const m = /^#fail-(L[1-4])$/.exec(window.location.hash);
      if (m) setFailTag(m[1]);
    };
    readHash();
    window.addEventListener("hashchange", readHash);
    return () => window.removeEventListener("hashchange", readHash);
  }, []);

  function remember(app: UpiApp, method: AppLaunchMethod, url: string) {
    const run: Run = { app, method, url, at: new Date().toISOString() };
    sessionStorage.setItem(LAST_RUN_KEY, JSON.stringify(run));
    setLastRun(run);
    setFailTag(null);
  }

  function launchIntent(app: UpiApp, method: CheckoutLaunchMethod) {
    const url = buildIntentLaunchUrl(app, method, fallbackUrlFor(window.location.href, `fail-${method}`));
    remember(app, method, url);
    window.history.replaceState(null, "", window.location.pathname + window.location.search);
    window.location.assign(url);
  }

  function record() {
    if (!lastRun) return;
    const next: Result[] = [
      ...results,
      { ...lastRun, outcome, failReturned: failTag === lastRun.method, browser: browserLabel(ua), note: note.trim() }
    ];
    localStorage.setItem(RESULTS_KEY, JSON.stringify(next));
    setResults(next);
    setNote("");
  }

  const table = [
    "| App | Method | Outcome | #fail came back | Browser | Note | Time |",
    "|---|---|---|---|---|---|---|",
    ...results.map(
      (r) =>
        `| ${UPI_APPS.find((a) => a.id === r.app)?.label ?? r.app} | ${r.method} | ${r.outcome} | ${r.failReturned ? "yes" : "no"} | ${r.browser} | ${r.note.replace(/\|/g, "/")} | ${r.at} |`
    ),
    "",
    `UA: ${ua}`
  ].join("\n");

  async function copyTable() {
    try {
      await navigator.clipboard.writeText(table);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  const l4Href: Partial<Record<UpiApp, string>> = {
    gpay: "tez://upi",
    phonepe: "phonepe://",
    paytm: "paytmmp://"
  };

  return (
    <main className="mx-auto max-w-md space-y-4 px-3 py-5 text-[#111319]" data-testid="upi-launch-lab">
      <header>
        <h1 className="text-xl font-extrabold">UPI app-launch lab</h1>
        <p className="text-xs text-[#5e6473]">
          Preview only. No payment data is sent: each button only tries to open the app. Tap one, then come back and
          record what happened.
        </p>
        <p className="mt-1 break-all font-mono text-[10px] text-[#5e6473]" data-testid="lab-ua">
          {browserLabel(ua)} · {ua}
        </p>
      </header>

      <section className="rounded-2xl border border-[#e4e6f0] bg-white p-3" data-testid="lab-last-run">
        <h2 className="text-sm font-extrabold">Last run</h2>
        {lastRun ? (
          <>
            <p className="text-sm" data-testid="lab-last-run-label">
              {UPI_APPS.find((a) => a.id === lastRun.app)?.label} · {lastRun.method} ({METHOD_NOTES[lastRun.method]})
            </p>
            <p className="break-all font-mono text-[10px] text-[#5e6473]" data-testid="lab-last-run-url">
              {lastRun.url}
            </p>
            <p
              className={`mt-1 text-sm font-bold ${failTag === lastRun.method ? "text-red-700" : "text-[#5e6473]"}`}
              data-testid="lab-fail-returned"
              data-fail={failTag ?? ""}
            >
              {failTag === lastRun.method
                ? `#fail-${failTag} came back: Chrome used the fallback (the app did not open).`
                : lastRun.method === "L4"
                  ? "L4 has no fallback URL; record what you saw."
                  : "No #fail tag came back."}
            </p>
          </>
        ) : (
          <p className="text-sm text-[#5e6473]">Nothing run yet.</p>
        )}
      </section>

      {UPI_APPS.map((app) => (
        <section key={app.id} className="rounded-2xl border border-[#e4e6f0] bg-white p-3">
          <h2 className="text-sm font-extrabold">
            {app.label} <span className="font-mono text-[10px] font-normal text-[#5e6473]">{app.androidPackage}</span>
          </h2>
          <div className="mt-2 grid grid-cols-2 gap-2">
            {METHODS.map((m) => {
              const cls =
                "flex min-h-12 flex-col items-start justify-center rounded-xl border border-[#5b3df5]/40 px-3 py-2 text-left";
              const body = (
                <>
                  <span className="text-sm font-extrabold">{m}</span>
                  <span className="text-[10px] text-[#5e6473]">{METHOD_NOTES[m]}</span>
                </>
              );
              if (m !== "L4") {
                return (
                  <button
                    key={m}
                    type="button"
                    className={cls}
                    onClick={() => launchIntent(app.id, m)}
                    data-testid={`lab-btn-${app.id}-${m}`}
                  >
                    {body}
                  </button>
                );
              }
              if (app.id === "gpay") {
                return (
                  <a key={m} href="tez://upi" className={cls} onClick={() => remember("gpay", "L4", l4Href.gpay!)} data-testid="lab-btn-gpay-L4">
                    {body}
                  </a>
                );
              }
              if (app.id === "phonepe") {
                return (
                  <a key={m} href="phonepe://" className={cls} onClick={() => remember("phonepe", "L4", l4Href.phonepe!)} data-testid="lab-btn-phonepe-L4">
                    {body}
                  </a>
                );
              }
              if (app.id === "paytm") {
                return (
                  <a key={m} href="paytmmp://" className={cls} onClick={() => remember("paytm", "L4", l4Href.paytm!)} data-testid="lab-btn-paytm-L4">
                    {body}
                  </a>
                );
              }
              return (
                <span key={m} className={`${cls} opacity-50`} data-testid={`lab-btn-${app.id}-L4`}>
                  <span className="text-sm font-extrabold">L4</span>
                  <span className="text-[10px] text-[#5e6473]">BHIM has no app scheme</span>
                </span>
              );
            })}
          </div>
        </section>
      ))}

      <section className="space-y-2 rounded-2xl border border-[#e4e6f0] bg-white p-3" data-testid="lab-record-form">
        <h2 className="text-sm font-extrabold">Record result</h2>
        <fieldset className="grid grid-cols-2 gap-2">
          {OUTCOMES.map((o) => (
            <label key={o} className="flex min-h-11 items-center gap-2 rounded-xl border border-[#e4e6f0] px-2 text-sm">
              <input type="radio" name="outcome" checked={outcome === o} onChange={() => setOutcome(o)} />
              {o}
            </label>
          ))}
        </fieldset>
        <input
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Note (optional), e.g. opened the home screen"
          className="min-h-11 w-full rounded-xl border border-[#d6d9e4] px-3 text-sm"
        />
        <button
          type="button"
          onClick={record}
          disabled={!lastRun}
          className="min-h-12 w-full rounded-xl bg-[#5b3df5] text-sm font-extrabold text-white disabled:opacity-40"
          data-testid="lab-record-btn"
        >
          Record result
        </button>
      </section>

      <section className="space-y-2 rounded-2xl border border-[#e4e6f0] bg-white p-3" data-testid="lab-results">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-extrabold">Results ({results.length})</h2>
          <div className="flex gap-2">
            <button type="button" onClick={() => void copyTable()} className="min-h-11 rounded-xl border px-3 text-xs font-bold">
              {copied ? "Copied" : "Copy all"}
            </button>
            <button
              type="button"
              onClick={() => {
                localStorage.removeItem(RESULTS_KEY);
                setResults([]);
              }}
              className="min-h-11 rounded-xl border px-3 text-xs font-bold"
            >
              Clear
            </button>
          </div>
        </div>
        <p className="text-[11px] text-[#5e6473]">No lab results table exists, so results stay on this phone. Copy them and paste into the PR.</p>
        <textarea readOnly value={table} rows={8} className="w-full rounded-xl border border-[#d6d9e4] p-2 font-mono text-[10px]" data-testid="lab-results-text" />
      </section>
    </main>
  );
}
