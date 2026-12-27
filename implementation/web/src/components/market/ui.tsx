"use client";

import { useState, type ReactNode } from "react";

export const rs = (n: number) => `₹${n.toLocaleString("en-IN")}`;
export const day = (s: string | null) => (s ? new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" }).format(new Date(s)) : "");
export const inputCls = "mt-1 w-full min-h-12 rounded-xl border border-[#d5d8e6] bg-white px-3 text-base text-[#111319] outline-none focus:border-[#a01aa6]";

export function Box({ title, note, children }: { title?: string; note?: string; children: ReactNode }) {
  return (
    <section className="rounded-3xl border border-[#e4e6f0] bg-white p-5">
      {title ? <h2 className="text-lg font-extrabold tracking-tight">{title}</h2> : null}
      {note ? <p className="mt-0.5 text-sm text-[#5e6473]">{note}</p> : null}
      <div className={title ? "mt-4" : ""}>{children}</div>
    </section>
  );
}
export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block text-sm font-bold text-[#111319]">
      {label}
      {children}
      {hint ? <span className="mt-1 block text-xs font-medium text-[#5e6473]">{hint}</span> : null}
    </label>
  );
}
/** A button that waits for its work and shows the answer in plain words. */
export function Go({ children, run, quiet, disabled }: { children: ReactNode; run: () => Promise<string | void>; quiet?: boolean; disabled?: boolean }) {
  const [busy, setBusy] = useState(false), [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null);
  return (
    <div>
      <button
        type="button" disabled={busy || disabled}
        onClick={async () => { setBusy(true); setMsg(null); try { const t = await run(); setMsg(t ? { ok: true, t } : null); } catch (e) { setMsg({ ok: false, t: e instanceof Error ? e.message : "Please try again." }); } finally { setBusy(false); } }}
        className={`min-h-12 w-full rounded-full px-5 font-bold disabled:opacity-50 ${quiet ? "border border-[#d5d8e6] bg-white text-[#111319]" : "bg-[#a01aa6] text-white"}`}
      >{busy ? "Please wait…" : children}</button>
      {msg ? <p role="status" className={`mt-2 text-sm font-semibold ${msg.ok ? "text-[#0a7a43]" : "text-[#c02636]"}`}>{msg.t}</p> : null}
    </div>
  );
}
const TONE: Record<string, string> = { PAID: "bg-[#e3f7ec] text-[#0a7a43]", READY: "bg-[#f9e6fa] text-[#7f1285]", MATCHED: "bg-[#f9e6fa] text-[#7f1285]", CHECKING: "bg-[#fff3d9] text-[#8a5a00]", "REFUND DUE": "bg-[#ffe6e8] text-[#c02636]", REFUNDED: "bg-[#eef0f5] text-[#5e6473]" };
const WORD: Record<string, string> = { CHECKING: "Checking with bank", MATCHED: "Money received", READY: "Settlement ready", PAID: "Settled", "REFUND DUE": "Refund due", REFUNDED: "Refunded", "NOT RECEIVED": "Money not received", TEST: "Test", FREE: "Free" };
export const Stage = ({ s }: { s: string }) => <span className={`inline-block rounded-xl px-2.5 py-1 text-xs font-bold leading-4 ${TONE[s] ?? "bg-[#eef0f5] text-[#5e6473]"}`}>{WORD[s] ?? s}</span>;
export function Num({ label, value, big }: { label: string; value: string; big?: boolean }) {
  return <div className="rounded-2xl bg-[#f6f7fb] p-4"><div className={`${big ? "text-2xl" : "text-xl"} font-extrabold tabular-nums tracking-tight`}>{value}</div><div className="text-sm text-[#5e6473]">{label}</div></div>;
}
export async function call<T>(url: string, body: unknown): Promise<T> {
  const r = await fetch(url, body instanceof FormData ? { method: "POST", body } : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const j = (await r.json().catch(() => ({ error: "Please try again." }))) as T & { error?: string };
  if (!r.ok) throw new Error(j.error ?? "Please try again.");
  return j;
}
/** Phone photos are 4 to 10 MB: make them small before sending. */
export async function smallPhoto(f: File, max = 1600): Promise<Blob> {
  try {
    const bmp = await createImageBitmap(f, { imageOrientation: "from-image" }), k = Math.min(1, max / Math.max(bmp.width, bmp.height)), c = document.createElement("canvas");
    c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k); c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
    return await new Promise<Blob>((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error("photo"))), "image/jpeg", 0.85));
  } catch { return f; }
}
export const LOGIN_LINK = "https://wa.me/919360403302?text=LOGIN";
export function LoginBox({ who }: { who: string }) {
  return (
    <Box title="Log in with WhatsApp" note={who}>
      <ol className="list-decimal space-y-1 pl-5 text-sm text-[#3b4050]"><li>Tap the button. WhatsApp opens with the word LOGIN.</li><li>Press Send.</li><li>Open the link we send you. It works for 10 minutes.</li></ol>
      <a href={LOGIN_LINK} className="mt-4 flex min-h-12 items-center justify-center rounded-full bg-[#1a9e55] px-5 font-bold text-white">Log in with WhatsApp</a>
    </Box>
  );
}
