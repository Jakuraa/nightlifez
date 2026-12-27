"use client";

import { useState } from "react";
import { call, day, Field, Go, inputCls } from "@/components/market/ui";
import { Card, Chip, Grid, List, Panel, useData, Wait } from "@/components/admin/parts";
import type { TeamRole } from "@/lib/marketplace/team";
import type { TabProps } from "./OrganiserApp";
import { CopyButton } from "./Share";
import { api, ROLE, type TeamData } from "./types";

const ROLES: TeamRole[] = ["DOOR", "MANAGER", "MARKETING", "ACCOUNTS"], empty = { name: "", phone: "", role: "DOOR" as TeamRole };
export function Team({ org, o }: TabProps) {
  const { data, state, reload } = useData<TeamData>(api(org, "view=team")), [f, setF] = useState(empty), [at, setAt] = useState<TeamData["team"][number] | null>(null);
  if (!data) return <Wait state={state} reload={reload} />;
  const roles = (value: TeamRole, set: (r: TeamRole) => void) => <fieldset><legend className="text-sm font-bold">What do they do?</legend><div className="mt-2 grid gap-2 sm:grid-cols-2">{ROLES.map((r) => <button key={r} type="button" aria-pressed={value === r} onClick={() => set(r)} className={`rounded-2xl border p-3 text-left ${value === r ? "border-[#5b3df5] bg-[#f1eeff]" : "border-[#d5d8e6] bg-white"}`}><b className="block">{ROLE[r][0]}</b><span className="text-sm text-[#5e6473]">{ROLE[r][1]}</span></button>)}</div></fieldset>;
  const invite = `You are in the team of ${o.name} on NIGHTLIFEZ.\n\n1. Send LOGIN ORGANISER on WhatsApp to +91 93604 03302 from this number\n2. Open the link you get\n\nOn a computer: https://partner.nightlifez.com`;
  return (
    <div className="space-y-4">
      <Card title="Add somebody" note="They log in with their own WhatsApp number and see only their part. Bank details, settlements and cancelling stay with you.">
        <div className="space-y-4"><div className="grid gap-4 sm:grid-cols-2"><Field label="Name"><input className={inputCls} maxLength={60} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field><Field label="WhatsApp number"><input className={inputCls} type="tel" inputMode="tel" maxLength={18} value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field></div>{roles(f.role, (role) => setF({ ...f, role }))}<div className="sm:max-w-xs"><Go run={async () => { await call(api(org), { action: "member", ...f }); setF(empty); await reload(); return "Added. Send them the invitation below."; }}>Add to team</Go></div></div>
      </Card>
      <Grid>
        <Card title="Your team" action={data.team.length ? <CopyButton text={invite}>Copy invitation</CopyButton> : undefined}><List rows={data.team} id={(m) => m.id} step={10} open={setAt} empty="Only you so far." cols={[{ name: "Name", main: true, get: (m) => <>{m.name}<span className="block text-xs font-medium text-[#5e6473]">{m.phone}</span></> }, { name: "Role", left: true, get: (m) => <Chip tone="main">{ROLE[m.role][0]}</Chip> }, { name: "Last here", get: (m) => (m.lastSeen ? day(m.lastSeen) : "Not yet") }]} /></Card>
        <Card title="Who did what" note="The newest changes in your account."><ul className="space-y-3 text-sm">{data.history.slice(0, 20).map((h, i) => <li key={i} className="flex justify-between gap-3"><span className="min-w-0 break-words"><b>{h.who}</b> {h.what}</span><span className="shrink-0 text-[#5e6473]">{day(h.at)}</span></li>)}</ul></Card>
      </Grid>
      {at ? <Panel title={at.name} close={() => setAt(null)}><div className="space-y-4">{roles(at.role, (role) => setAt({ ...at, role }))}<Go run={async () => { await call(api(org), { action: "member", name: at.name, phone: at.phone, role: at.role }); await reload(); setAt(null); }}>Save</Go><Go quiet run={async () => { if (!window.confirm(`Remove ${at.name}? The access ends at once.`)) return; await call(api(org), { action: "memberOff", id: at.id }); await reload(); setAt(null); }}>Remove from team</Go></div></Panel> : null}
    </div>
  );
}
