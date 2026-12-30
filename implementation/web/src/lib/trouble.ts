"use client";
/** Remembers the last things that went wrong on this page, so a report says what happened without the person having to explain it. Never what somebody typed. */
const trail: string[] = [];
export const lastTrouble = () => trail.slice(-6);
export function trouble(text: string): void { trail.push(`${new Date().toISOString().slice(11, 19)} ${text}`.slice(0, 200)); if (trail.length > 12) trail.shift(); }
export const phoneKind = () => { const u = navigator.userAgent, os = /Android [\d.]+/.exec(u)?.[0] ?? (/(?:iPhone )?OS ([\d_]+)/.exec(u) ? `iPhone iOS ${/OS ([\d_]+)/.exec(u)![1]!.replace(/_/g, ".")}` : /Windows|Mac OS X|Linux/.exec(u)?.[0] ?? ""), b = /Instagram|FBAN|FBAV|SamsungBrowser|EdgA?|CriOS|Firefox|Chrome|Safari/.exec(u)?.[0] ?? ""; return `${os} ${({ FBAN: "Facebook", FBAV: "Facebook", CriOS: "Chrome", Edg: "Edge", EdgA: "Edge" } as Record<string, string>)[b] ?? b} ${innerWidth}×${innerHeight}`.trim(); };
let sent = 0;
/** Tells the team that a page broke. Quiet, at most 5 times for one visit, and never in the way of the page. */
export function crash(text: string, where = "", api = false): void {
  trouble(text); if (sent >= 5 || !text) return; sent++;
  try { void fetch("/api/market/report", { method: "POST", keepalive: true, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "crash", text, where: where.slice(0, 300), api, page: location.pathname + location.hash.slice(0, 30), device: phoneKind() }) }).catch(() => {}); } catch { /* the page goes on */ }
}
export interface AskReport { kind?: "problem" | "confused" | "spam" | "idea"; stage?: string; event?: string; title?: string }
/** Opens the report window from anywhere. */
export function openReport(x: AskReport = {}): void { window.dispatchEvent(new CustomEvent("nlz-report", { detail: x })); }
/** For whom an organiser works right now. */
let org = ""; export const setReportOrg = (id: string) => { org = id; }; export const reportOrg = () => org;
