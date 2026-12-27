"use client";

import { useEffect, useState } from "react";
import { call, Field, Go, inputCls, rs } from "@/components/market/ui";
import { num } from "@/components/admin/charts";
import { Card, Grid, List, Panel, useData, Wait } from "@/components/admin/parts";
import type { LinkRow } from "@/lib/marketplace/links";
import type { TabProps } from "./OrganiserApp";
import { ShareBody } from "./Share";
import { api, type AdsData } from "./types";

export function Ads({ d, org, openId }: TabProps & { openId: string }) {
  const { data, state, reload } = useData<AdsData>(api(org, "view=ads"), undefined, 120_000), live = (d.events ?? []).filter((e) => !e.over && e.status !== "CANCELLED"), onSale = live.filter((e) => e.status === "PUBLISHED");
  const [f, setF] = useState({ name: "", channel: d.channels[0] ?? "", eventId: openId || onSale[0]?.id || live[0]?.id || "" }), [at, setAt] = useState<LinkRow | null>(null), [ask, setAsk] = useState({ eventId: onSale[0]?.id ?? "", budget: "", note: "" }), [t, setT] = useState({ meta: "", google: "", label: "" });
  useEffect(() => { if (data) setT(data.tags); }, [data?.tags.meta, data?.tags.google, data?.tags.label]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!data) return <Wait state={state} reload={reload} />;
  const l = data.links, spent = l.reduce((a, x) => a + x.spend, 0), sales = l.reduce((a, x) => a + x.sales, 0);
  return (
    <div className="space-y-4">
      <Card title="Make a tracking link" note="Use a different link for each reel, story, ad or influencer. You see here which one sells.">
        {!live.length ? <p className="text-sm text-[#5e6473]">Add an event first.</p> : <><div className="grid gap-4 sm:grid-cols-3"><Field label="Name" hint="Only you see it, for example Reel 1"><input className={inputCls} maxLength={40} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field><Field label="Where will you use it?"><select className={inputCls} value={f.channel} onChange={(e) => setF({ ...f, channel: e.target.value })}>{d.channels.map((c) => <option key={c}>{c}</option>)}</select></Field><Field label="Event"><select className={inputCls} value={f.eventId} onChange={(e) => setF({ ...f, eventId: e.target.value })}>{live.map((e) => <option key={e.id} value={e.id}>{e.title}</option>)}</select></Field></div><div className="mt-4 sm:max-w-xs"><Go run={async () => { await call(api(org), { action: "link", ...f }); setF({ ...f, name: "" }); await reload(); return "Your link is ready below."; }}>Make link</Go></div></>}
      </Card>
      <Card title="Your links" note={spent ? `${rs(spent)} spent, ${rs(sales)} sales from these links.` : "Visitors of the last 30 days, and all tickets sold. Tap a link to share it or to type what you spent."}>
        <List rows={l} id={(x) => x.code} step={10} open={setAt} empty="No links yet." search={(x) => `${x.name} ${x.event} ${x.channel}`} cols={[{ name: "Link", main: true, get: (x) => <>{x.name}<span className="block text-xs font-medium text-[#5e6473]">{x.channel} · {x.event}</span></> }, { name: "Visitors", get: (x) => num(x.visitors), sort: (x) => x.visitors }, { name: "Tapped Book", get: (x) => num(x.booked), sort: (x) => x.booked }, { name: "Tickets", get: (x) => num(x.tickets), sort: (x) => x.tickets }, { name: "Sales", get: (x) => rs(x.sales), sort: (x) => x.sales }, { name: "Spent", get: (x) => (x.spend ? rs(x.spend) : "–"), sort: (x) => x.spend }, { name: "Cost per ticket", get: (x) => (x.spend && x.tickets ? rs(Math.round(x.spend / x.tickets)) : "–") }]} />
      </Card>
      <Grid>
        <Card title="Your Meta pixel and Google tag" note="They run on your event pages only.">
          <div className="space-y-4"><Field label="Meta pixel ID" hint="In Meta Events Manager, under Data sources. Only the number."><input className={inputCls} inputMode="numeric" value={t.meta} onChange={(e) => setT({ ...t, meta: e.target.value })} placeholder="1234567890123456" /></Field><Field label="Google tag ID" hint="Google Ads starts with AW-, Analytics with G-."><input className={inputCls} value={t.google} autoCapitalize="characters" onChange={(e) => setT({ ...t, google: e.target.value })} placeholder="AW-1234567890" /></Field><Field label="Google Ads conversion label" hint="Optional. Counts everybody who finishes the booking form."><input className={inputCls} value={t.label} onChange={(e) => setT({ ...t, label: e.target.value })} /></Field>
            <Go run={async () => { setT(await call(api(org), { action: "tags", ...t })); return "Saved. It works on your pages within a few minutes."; }}>Save</Go></div>
          <p className="mt-4 text-sm text-[#5e6473]">Meta and Google get three signals: page opened, booking started, booking sent to WhatsApp. The payment happens inside WhatsApp, so paid tickets show in the table above, not in Meta or Google. Visitors can turn the tags off.</p>
        </Card>
        <Card title="We can run your Instagram ads" note="We set them up. You pay only the ad budget.">
          {onSale.length ? <div className="space-y-4"><Field label="Event"><select className={inputCls} value={ask.eventId} onChange={(e) => setAsk({ ...ask, eventId: e.target.value })}>{onSale.map((e) => <option key={e.id} value={e.id}>{e.title}</option>)}</select></Field><Field label="Your ad budget (₹)"><input className={inputCls} inputMode="numeric" value={ask.budget} onChange={(e) => setAsk({ ...ask, budget: e.target.value.replace(/\D/g, "") })} /></Field><Field label="Who should see it?" hint="Optional: area, age, music"><input className={inputCls} maxLength={300} value={ask.note} onChange={(e) => setAsk({ ...ask, note: e.target.value })} /></Field><Go quiet run={async () => { await call(api(org), { action: "askAds", eventId: ask.eventId, budget: Number(ask.budget), note: ask.note }); setAsk({ ...ask, budget: "", note: "" }); return "Thank you. We write to you on WhatsApp."; }}>Ask for ads</Go></div> : <p className="text-sm text-[#5e6473]">This opens when an event is on sale.</p>}
        </Card>
      </Grid>
      {at ? <Panel title={at.name} close={() => setAt(null)}><ShareBody url={at.url} file={`link-${at.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`} text={at.event} /><Spend x={at} run={async (n) => { await call(api(org), { action: "spend", code: at.code, spend: n }); await reload(); setAt(null); }} /><div className="mt-4"><Go quiet run={async () => { if (!window.confirm("Delete this link from the table? The address keeps working.")) return; await call(api(org), { action: "linkOff", code: at.code }); await reload(); setAt(null); }}>Delete link</Go></div></Panel> : null}
    </div>
  );
}
function Spend({ x, run }: { x: LinkRow; run: (n: number) => Promise<void> }) {
  const [v, setV] = useState(x.spend ? String(x.spend) : "");
  return <div className="mt-5 space-y-3 border-t border-[#eef0f5] pt-5"><Field label="Money you spent on this link (₹)" hint="Then you see the cost of one ticket."><input className={inputCls} inputMode="numeric" value={v} onChange={(e) => setV(e.target.value.replace(/\D/g, ""))} /></Field><Go run={() => run(Number(v || 0))}>Save</Go></div>;
}
