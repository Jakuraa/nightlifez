"use client";

import { useState } from "react";
import { call, day, Go, rs } from "@/components/market/ui";
import type { Desk } from "@/lib/mates/mates";
import { num, Tile } from "./charts";
import { Card, Chip, Panel, useData, Wait } from "./parts";

const API = "/api/admin/mates";
/** Mates for the owner: does it sell tickets, and is everybody behaving. Only real people are counted; the bot is not a person here. */
export function MatesDesk({ can, boss }: { can: boolean; boss: boolean }) {
  const x = useData<Desk>(API, undefined, 60_000), d = x.data, [chat, setChat] = useState<{ name: string; text: string; at: string }[] | null>(null), act = (b: Record<string, unknown>, ask = "") => async () => { if (ask && !window.confirm(ask)) return; await call(API, b); await x.reload(); };
  if (!d) return <Wait state={x.state} reload={x.reload} />;
  return <Card title="Mates" note="Guests see who else goes, say hi and go together. Only real people are counted. Their numbers are never shown to each other.">
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4"><Tile label="People" value={num(d.people)} sub={`${num(d.women)} women, ${num(d.men)} men, ${num(d.here)} here now`} /><Tile label="“I'm going”" value={num(d.going)} sub="for coming nights" /><Tile label="Mates made" value={num(d.mates)} sub={`${num(d.chats)} chats`} /><Tile label="Tickets after joining" value={num(d.tickets)} sub={rs(d.money)} /></div>
    {d.top.length ? <div className="mt-5"><h3 className="font-extrabold">Most wanted nights</h3><ul className="mt-2 divide-y divide-[#eef0f5]">{d.top.map((t) => <li key={t.title} className="flex justify-between gap-3 py-2"><span className="min-w-0 truncate">{t.title}</span><b className="shrink-0 tabular-nums">{num(t.n)} going, {num(t.taps)} taps</b></li>)}</ul></div> : null}
    {d.held.length ? <div className="mt-5"><h3 className="font-extrabold">People with a report</h3><ul className="mt-2 divide-y divide-[#eef0f5]">{d.held.map((h) => <li key={h.id} className="flex flex-wrap items-center justify-between gap-3 py-3"><span><b>{h.name}</b> {h.held ? <Chip tone="bad">On hold</Chip> : null}<span className="block text-sm text-[#5e6473]">{h.gender}, {h.reports} {h.reports === 1 ? "report" : "reports"}</span></span>{can ? <span className="flex flex-wrap gap-2">{h.held ? null : <Go quiet run={act({ action: "hold", id: h.id })}>Put on hold</Go>}<Go quiet run={act({ action: "allow", id: h.id }, "Clear the reports and let this person in again?")}>Allow</Go>{h.photo ? <Go quiet run={act({ action: "photo", id: h.id }, "Remove the photo?")}>Remove photo</Go> : null}</span> : null}</li>)}</ul></div> : null}
    {d.reported.length ? <div className="mt-5"><h3 className="font-extrabold">Reported chats</h3><ul className="mt-2 divide-y divide-[#eef0f5]">{d.reported.map((c) => <li key={c.id} className="flex items-center justify-between gap-3 py-2"><span>{c.title}, {day(c.at)}</span><Go quiet run={async () => { setChat((await (await fetch(`${API}?chat=${c.id}`, { cache: "no-store" })).json() as { chat?: { name: string; text: string; at: string }[] }).chat ?? []); }}>Read</Go></li>)}</ul></div> : null}
    <div className="mt-5 grid gap-2 sm:max-w-md sm:grid-cols-2">{can ? <Go quiet run={act({ action: "clear", id: "bengaluru" }, "Delete all lines in the Bengaluru lounge?")}>Empty the lounge</Go> : null}{boss ? <Go quiet run={act({ action: "switch", on: d.off ? "yes" : "no" }, d.off ? "" : "Close Mates for all guests? Tickets are not touched.")}>{d.off ? "Open Mates again" : "Switch Mates off"}</Go> : null}</div>
    {chat ? <Panel title="Reported chat" close={() => setChat(null)}>{chat.length ? <ul className="space-y-2">{chat.map((l, i) => <li key={i} className="rounded-2xl bg-[#f6f7fb] p-3"><b className="text-xs">{l.name}</b><p className="whitespace-pre-line break-words">{l.text}</p></li>)}</ul> : <p>No messages are left.</p>}</Panel> : null}
  </Card>;
}
