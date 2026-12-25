"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { arrive, track } from "@/lib/insights/track";

const STAFF = /^\/(admin|organiser|promoter|creator|venue-portal|staff|account|lab|stats|offline)(\/|$)/;
/** Counts one view per opened page. Staff pages are never counted. */
export function VisitTracker() {
  const path = usePathname() || "/", first = useRef(true), last = useRef("");
  useEffect(() => {
    if (first.current) { first.current = false; arrive(); }
    if (last.current === path) return;
    last.current = path;
    if (!STAFF.test(path)) track("view", path);
  }, [path]);
  return null;
}
