"use client";

import { useEffect, useState } from "react";
import "./theme-dark.css";

export type Look = "system" | "light" | "dark";
const LIST: [Look, string, string][] = [["system", "System", "M4 5h16v11H4zM9 20h6M12 16v4"], ["light", "Light", "M12 8a4 4 0 100 8 4 4 0 000-8zM12 2v2m0 16v2M4.900 4.900l1.400 1.400m11.400 11.400l1.400 1.400M2 12h2m16 0h2M4.900 19.100l1.400-1.400M17.700 6.300l1.400-1.400"], ["dark", "Dark", "M20 14.500A8 8 0 019.500 4 8 8 0 1020 14.500z"]];
/** Dark, light, or like the phone. Only the admin page and the organiser pages use it; the public website stays as it is. Kept on this device, for each side on its own. */
export function useLook(side: "admin" | "organiser", first: Look): [Look, (l: Look) => void] {
  const [look, setLook] = useState<Look>(first), key = `nlz_look_${side}`;
  useEffect(() => { try { const l = localStorage.getItem(key); if (l === "system" || l === "light" || l === "dark") setLook(l); } catch { /* private window */ } }, [key]);
  useEffect(() => {
    const h = document.documentElement, m = matchMedia("(prefers-color-scheme: dark)"), put = () => { if (look === "dark" || (look === "system" && m.matches)) h.dataset.nlz = "dark"; else delete h.dataset.nlz; }; put(); m.addEventListener("change", put);
    return () => { m.removeEventListener("change", put); delete h.dataset.nlz; };
  }, [look]);
  return [look, (l) => { setLook(l); try { localStorage.setItem(key, l); } catch { /* private window */ } }];
}
export function LookPick({ look, set, onDark }: { look: Look; set: (l: Look) => void; /** stands on the black side menu */ onDark?: boolean }) {
  return <div role="group" aria-label="Look" className={`flex gap-1 rounded-xl p-1 ${onDark ? "bg-white/10" : "bg-[#eef0f5]"}`}>{LIST.map(([k, n, d]) => <button key={k} type="button" aria-pressed={look === k} title={n} onClick={() => set(k)} className={`flex min-h-10 flex-1 items-center justify-center gap-1 rounded-lg px-1 text-[11px] font-bold ${look === k ? (onDark ? "bg-white/20 text-white" : "bg-white text-[#111319] shadow-sm") : onDark ? "text-white/70 hover:text-white" : "text-[#5e6473]"}`}><svg viewBox="0 0 24 24" className="size-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>{n}</button>)}</div>;
}
