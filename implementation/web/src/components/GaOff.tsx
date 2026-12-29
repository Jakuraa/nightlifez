"use client";

import { useEffect, useState } from "react";
const KEY = "nlz_no_ga";
/** Switches Google Analytics off on this phone. */
export function GaOff() {
  const [off, setOff] = useState(false); useEffect(() => { try { setOff(localStorage.getItem(KEY) === "1"); } catch { /* private window */ } }, []);
  return <button type="button" className="mt-2 min-h-11 rounded-full border border-[#d5d8e6] bg-white px-5 font-bold" onClick={() => { try { if (off) localStorage.removeItem(KEY); else localStorage.setItem(KEY, "1"); setOff(!off); if (!off) location.reload(); } catch { /* private window */ } }}>{off ? "Google Analytics is off on this phone. Switch on" : "Switch Google Analytics off on this phone"}</button>;
}
