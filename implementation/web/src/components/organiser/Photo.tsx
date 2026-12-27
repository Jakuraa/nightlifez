"use client";

import { useState } from "react";
import { call, smallPhoto } from "@/components/market/ui";
import { api } from "./types";

export function Photo({ kind, value, onDone, org }: { kind: "ID" | "EVENT"; value: string; onDone: (id: string) => void; org: string }) {
  const [state, setState] = useState(""), [busy, setBusy] = useState(false);
  return (
    <div className="mt-1">
      {value && kind === "EVENT" ? <img src={`/api/media/${value}`} alt="Your event photo" className="mb-2 aspect-[2/1] w-full rounded-2xl object-cover object-[50%_25%]" /> : null}
      <label className="flex min-h-12 cursor-pointer items-center justify-center rounded-xl border border-dashed border-[#9aa0b5] bg-[#f6f7fb] px-3 text-center text-sm font-bold focus-within:border-[#5b3df5]">
        {busy ? "Uploading…" : value ? "✓ Photo added. Tap to change" : "Choose a photo"}
        <input type="file" accept="image/*" className="sr-only" onChange={async (e) => {
          const f = e.target.files?.[0]; e.target.value = ""; if (!f) return; setBusy(true); setState("");
          try { const d = new FormData(); d.set("kind", kind); d.set("file", new File([await smallPhoto(f)], "photo.jpg", { type: "image/jpeg" })); onDone((await call<{ id: string }>(api(org), d)).id); }
          catch (x) { setState(x instanceof Error ? x.message : "Please try again"); } finally { setBusy(false); }
        }} />
      </label>
      {state ? <p role="alert" className="mt-1 text-sm font-semibold text-[#c02636]">{state}</p> : null}
    </div>
  );
}
