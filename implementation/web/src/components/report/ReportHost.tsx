"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { crash, type AskReport } from "@/lib/trouble";

const Window = dynamic(() => import("./ReportForm").then((m) => m.ReportWindow), { ssr: false });
/** Listens for errors on every page, and opens the report window when somebody asks for it. The window itself loads only then. */
export function ReportHost() {
  const [ask, setAsk] = useState<AskReport | null>(null);
  useEffect(() => {
    const open = (e: Event) => setAsk((e as CustomEvent<AskReport>).detail ?? {}), at = (s?: string) => (s ?? "").split("\n").slice(1, 4).join(" ").trim();
    const err = (e: ErrorEvent) => { if (e.message && (!e.filename || e.filename.startsWith(location.origin))) crash(e.message, at(e.error?.stack) || `${e.filename}:${e.lineno}`); };
    const rej = (e: PromiseRejectionEvent) => { const r = e.reason as Error | undefined; if (r instanceof Error) crash(r.message, at(r.stack)); };
    addEventListener("nlz-report", open); addEventListener("error", err); addEventListener("unhandledrejection", rej); return () => { removeEventListener("nlz-report", open); removeEventListener("error", err); removeEventListener("unhandledrejection", rej); };
  }, []);
  return ask ? <Window ask={ask} close={() => setAsk(null)} /> : null;
}
