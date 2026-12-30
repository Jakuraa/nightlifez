"use client";

import type { ReactNode } from "react";
import { openReport, type AskReport } from "@/lib/trouble";

/** One button for every page: "Report this event", "Report a problem", "Stuck? Tell us". */
export function ReportButton({ ask, className, children }: { ask: AskReport; className?: string; children: ReactNode }) { return <button type="button" data-nt onClick={() => openReport(ask)} className={className ?? "min-h-11 text-sm font-bold text-[#1f4fe0] underline underline-offset-4"}>{children}</button>; }
