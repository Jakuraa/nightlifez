"use client";

import { useEffect, useRef, useState } from "react";
import { call, smallPhoto } from "@/components/market/ui";
import { draw, type Fit, fitFor, openPhoto, type Quality, qualityOf, type Shape, toJpeg, WIDE } from "@/lib/photo";
import { api } from "./types";

export const PHOTO_HINT = "Best: a sharp, wide photo, 1500 × 1000 pixels or more. A poster works too: we show all of it and nothing is stretched.";
/** Choose, see how it fits, move it, done. An ID photo goes as it is. */
export function Photo({ kind, value, onDone, org, add, shape = WIDE }: { shape?: Shape; kind: "ID" | "EVENT"; value: string; onDone: (id: string) => void; org: string; /** one more photo for a list */ add?: boolean }) {
  const [state, setState] = useState(""), [busy, setBusy] = useState(false), [b, setB] = useState<ImageBitmap | null>(null), [q, setQ] = useState<Quality | null>(null), [fit, setFit] = useState<Fit>("crop"), [move, setMove] = useState(50), c = useRef<HTMLCanvasElement>(null), card = useRef<HTMLCanvasElement>(null);
  useEffect(() => { if (!b || !c.current) return; draw(b, c.current, shape, fit, move); const s = card.current?.getContext("2d"); if (s && card.current) { const f = c.current, w = Math.min(f.width, f.height * (4 / 3)); card.current.width = 320; card.current.height = 240; s.imageSmoothingQuality = "high"; s.drawImage(f, (f.width - w) / 2, 0, w, f.height, 0, 0, 320, 240); } }, [b, fit, move, shape]);
  useEffect(() => () => b?.close(), [b]);
  const send = async (blob: Blob) => { const d = new FormData(); d.set("kind", kind); d.set("file", new File([blob], "photo.jpg", { type: "image/jpeg" })); onDone((await call<{ id: string }>(api(org), d)).id); };
  const work = async (f: () => Promise<void>) => { setBusy(true); setState(""); try { await f(); } catch (x) { setState(x instanceof Error ? x.message : "Please try again."); } finally { setBusy(false); } };
  const pick = (f: File) => work(async () => { if (kind === "ID") return send(await smallPhoto(f)); const x = await openPhoto(f), y = qualityOf(x); if (!y.ok) { x.close(); throw new Error(y.say); } setQ(y); setFit(fitFor(x.width, x.height, shape)); setMove(x.height > x.width ? 25 : 50); setB(x); });
  const btn = (on: boolean) => `min-h-11 rounded-full px-4 text-sm font-bold ${on ? "bg-[#111319] text-white" : "border border-[#d5d8e6] bg-white"}`;
  if (b) return <div className="col-span-full mt-1 max-w-xl space-y-3 rounded-2xl bg-[#f6f7fb] p-3">
    <canvas ref={c} aria-label="How the photo looks on your page" role="img" className="block w-full rounded-2xl bg-[#111319]" />
    <div className="flex items-end gap-3"><div className={shape === WIDE ? "" : "hidden"}><p className="mb-1 text-xs font-bold text-[#5e6473]">In the list</p><canvas ref={card} aria-label="How the photo looks in the list" role="img" className="block w-28 rounded-xl bg-[#111319]" /></div><div className="min-w-0 flex-1 space-y-2"><div className="flex flex-wrap gap-2"><button type="button" aria-pressed={fit === "crop"} className={btn(fit === "crop")} onClick={() => setFit("crop")}>Fill</button><button type="button" aria-pressed={fit === "whole"} className={btn(fit === "whole")} onClick={() => setFit("whole")}>Show all</button></div>{fit === "crop" ? <label className="block text-xs font-bold text-[#5e6473]">Move it<input type="range" min={0} max={100} value={move} onChange={(e) => setMove(Number(e.target.value))} className="block h-9 w-full accent-[#1f4fe0]" /></label> : null}</div></div>
    {q ? <p role="status" className={`text-sm font-semibold ${q.level === "good" ? "text-[#0a6b3b]" : "text-[#7a4f00]"}`}>{q.say}</p> : null}
    <div className="grid grid-cols-2 gap-2"><button type="button" disabled={busy} onClick={() => void work(async () => { await send(await toJpeg(c.current!)); setB(null); })} className="min-h-12 rounded-full nlz-rgb px-4 font-bold text-white disabled:opacity-60">{busy ? "Uploading…" : "Use this photo"}</button><button type="button" disabled={busy} onClick={() => setB(null)} className="min-h-12 rounded-full border border-[#d5d8e6] bg-white px-4 font-bold">Another one</button></div>{state ? <p role="alert" className="text-sm font-semibold text-[#c02636]">{state}</p> : null}</div>;
  return (
    <div className={`mt-1 ${state && add ? "col-span-full" : ""}`}>
      {value && kind === "EVENT" ? <img src={`/api/media/${value}`} alt="Your photo" className={`mb-2 w-full rounded-2xl object-cover ${shape === WIDE ? "aspect-[3/2]" : "aspect-square max-w-64"}`} /> : null}
      <label className={`flex cursor-pointer items-center justify-center rounded-xl border border-dashed border-[#9aa0b5] bg-[#f6f7fb] px-3 text-center text-sm font-bold focus-within:border-[#1f4fe0] ${add ? "aspect-[3/2] min-h-12 w-full max-w-60" : "min-h-12"}`}>
        {busy ? "Please wait…" : add ? "+ Photo" : value ? "✓ Photo added. Tap to change" : "Choose a photo"}
        <input type="file" accept="image/*" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void pick(f); }} />
      </label>
      {state ? <p role="alert" className="mt-1 text-sm font-semibold text-[#c02636]">{state}</p> : null}
    </div>
  );
}
/** The title above a photo. Not a <label>: a tap on the picture must not press the first button in it. */
export function PhotoField({ label, hint, ...p }: { label: string; hint?: string } & Parameters<typeof Photo>[0]) { return <div role="group" aria-label={label}><p className="text-sm font-bold">{label}</p>{hint ? <p className="mt-0.5 text-xs text-[#5e6473]">{hint}</p> : null}<Photo {...p} /></div>; }
