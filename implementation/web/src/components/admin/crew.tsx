"use client";

import { useState } from "react";
import { call, Go, rs } from "@/components/market/ui";
import type { Desk } from "@/lib/crew/crew";
import { num, Tile } from "./charts";
import { Card, Chip, Panel, useData, Wait } from "./parts";

const API = "/api/admin/crew", WHO: Record<string, string> = { MIX: "Mixed", WOMEN: "Women", MEN: "Men" };
/** Crew for the owner: does it sell tickets, and is everybody behaving. */
export function CrewDesk({ can, boss }: { can: boolean; boss: boolean }) {
  const x = useData<Desk>(API, undefined, 60_000), d = x.data, [chat, setChat] = useState<{ id: string; l: { name: string; text: string; at: string }[] } | null>(null), act = (b: Record<string, unknown>, ask = "") => async () => { if (ask && !window.confirm(ask)) return; await call(API, b); await x.reload(); };
  if (!d) return <Wait state={x.state} reload={x.reload} />;
  return <Card title="Crew" note="Four people who don't know each other go to one event together. A phone number is never shown to them.">
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4"><Tile label="People" value={num(d.people)} sub={`${num(d.women)} women, ${num(d.men)} men`} /><Tile label="Crews now" value={num(d.crews)} sub={`${num(d.full)} full, ${num(d.seated)} seats taken`} /><Tile label="Tickets after sitting down" value={num(d.tickets)} sub={rs(d.money)} /><Tile label="Mates made" value={num(d.mates)} /></div>
    {d.held.length ? <div className="mt-5"><h3 className="font-extrabold">People with a report</h3><ul className="mt-2 divide-y divide-[#eef0f5]">{d.held.map((h) => <li key={h.id} className="flex flex-wrap items-center justify-between gap-3 py-3"><span><b>{h.name}</b><span className="block text-sm text-[#5e6473]">{h.gender}, {h.reports} {h.reports === 1 ? "report" : "reports"}</span></span>{can ? <span className="flex gap-2">{h.name.includes("(on hold)") ? null : <Go quiet run={act({ action: "crewHold", id: h.id })}>Put on hold</Go>}<Go quiet run={act({ action: "crewAllow", id: h.id }, "Clear the reports and let this person in again?")}>Allow</Go>{h.photo ? <Go quiet run={act({ action: "crewPhoto", id: h.id }, "Remove the photo?")}>Remove photo</Go> : null}</span> : null}</li>)}</ul></div> : null}
    {d.list.length ? <div className="mt-5"><h3 className="font-extrabold">Crews</h3><ul className="mt-2 max-h-96 divide-y divide-[#eef0f5] overflow-y-auto">{d.list.map((c) => <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 py-3"><span className="min-w-0 flex-1 basis-48"><b className="block break-words">{c.title}</b><span className="text-sm text-[#5e6473]">{c.when}. {WHO[c.who]}, {c.taken} of 4, {c.tickets} with ticket</span></span>{c.closed ? <Chip tone="wait">Closed</Chip> : null}{c.reported ? <Go quiet run={async () => { setChat({ id: c.id, l: (await (await fetch(`${API}?chat=${c.id}`, { cache: "no-store" })).json() as { chat?: { name: string; text: string; at: string }[] }).chat ?? [] }); }}>Read reported chat</Go> : null}{can && !c.closed ? <Go quiet run={act({ action: "crewClose", id: c.id }, "Close this crew for everybody? Tickets stay valid.")}>Close</Go> : null}</li>)}</ul></div> : <p className="mt-5 text-[#5e6473]">No crews yet. The first one shows here as soon as a guest starts it.</p>}
    {boss ? <div className="mt-5 sm:max-w-xs"><Go quiet run={act({ action: "crewSwitch", on: d.off ? "yes" : "no" }, d.off ? "" : "Close Crew for all guests? Tickets are not touched.")}>{d.off ? "Open Crew again" : "Switch Crew off"}</Go></div> : null}
    {chat ? <Panel title="Reported chat" close={() => setChat(null)}>{chat.l.length ? <ul className="space-y-2">{chat.l.map((l, i) => <li key={i} className="rounded-2xl bg-[#f6f7fb] p-3"><b className="text-xs">{l.name}</b><p className="whitespace-pre-line break-words">{l.text}</p></li>)}</ul> : <p>No messages were written.</p>}</Panel> : null}
  </Card>;
}
