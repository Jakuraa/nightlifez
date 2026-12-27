"use client";

import { useEffect, useState } from "react";
import { Panel } from "@/components/admin/parts";
import { rs } from "@/components/market/ui";
import { eventUrl, type Ev } from "./types";

export function CopyButton({ text, children = "Copy link" }: { text: string; children?: string }) {
  const [ok, setOk] = useState(false);
  return <button type="button" onClick={async () => { try { await navigator.clipboard.writeText(text); } catch { const t = document.createElement("textarea"); t.value = text; document.body.appendChild(t); t.select(); document.execCommand("copy"); t.remove(); } setOk(true); setTimeout(() => setOk(false), 1800); }} className="min-h-11 rounded-full border border-[#d5d8e6] bg-white px-4 text-sm font-bold">{ok ? "Copied ✓" : children}</button>;
}
/** Link, WhatsApp message and QR code of one address. */
export function ShareBody({ url, text, file }: { url: string; text: string; file: string }) {
  const [qr, setQr] = useState("");
  useEffect(() => { let on = true; void import("qrcode").then((q) => q.toDataURL(url, { width: 900, margin: 2, errorCorrectionLevel: "M" })).then((s) => { if (on) setQr(s); }).catch(() => {}); return () => { on = false; }; }, [url]);
  return (
    <div className="space-y-4">
      <p className="break-all rounded-2xl bg-[#f6f7fb] p-4 text-sm font-semibold">{url}</p>
      <div className="flex flex-wrap gap-2"><CopyButton text={url} /><a href={`https://wa.me/?text=${encodeURIComponent(`${text}\n${url}`)}`} target="_blank" rel="noopener" className="inline-flex min-h-11 items-center rounded-full bg-[#147a41] px-5 text-sm font-bold text-white">Send on WhatsApp</a></div>
      <CopyButton text={`${text}\n${url}`}>Copy message with link</CopyButton>
      {qr ? <div className="rounded-2xl border border-[#e4e6f0] p-4 text-center"><img src={qr} alt="QR code of your event link" className="mx-auto w-52" /><a href={qr} download={`${file}-qr.png`} className="mt-2 inline-flex min-h-11 items-center text-sm font-bold text-[#a01aa6]">Download QR for posters</a></div> : null}
    </div>
  );
}
export function Share({ e, label = "Share" }: { e: Ev; label?: string }) {
  const [open, setOpen] = useState(false);
  return <><button type="button" onClick={() => setOpen(true)} className="min-h-11 rounded-full bg-[#a01aa6] px-5 text-sm font-bold text-white">{label}</button>
    {open ? <Panel title={`Share ${e.title}`} close={() => setOpen(false)}><ShareBody url={eventUrl(e.slug)} file={e.slug} text={`${e.title}\n📅 ${e.when}\n📍 ${e.venueName}\n🎟️ ${e.types.length > 1 && e.buyerPays ? "from " : ""}${e.buyerPays ? rs(e.buyerPays) : "Free entry"}\n\nBook here 👇`} /></Panel> : null}</>;
}
