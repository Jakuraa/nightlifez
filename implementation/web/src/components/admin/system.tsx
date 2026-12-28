"use client";

import { useState } from "react";
import { ALL_ROLES, type AuditLogEntry, type City, type FeatureFlag, type RefundRequest, type RoleAssignmentRecord, type SupportCase, type UserAccount } from "@nightlifez/shared";
import { AdminCreatorsTable } from "@/components/admin/AdminCreatorsTable";
import { call, day, Field, Go as Do, inputCls, rs } from "@/components/market/ui";
import { num, Tile } from "./charts";
import { Card, Chip, Grid, ink, List, Panel, Pick, useData, Wait } from "./parts";

export interface Overview { users: (UserAccount & { assignments: RoleAssignmentRecord[] })[]; supportCases: SupportCase[]; refunds: RefundRequest[]; featureFlags: FeatureFlag[]; auditLogs: AuditLogEntry[]; cities: City[] }
interface Ops { healthy: boolean; dbConnected: boolean; dbLatencyMs: number | null; environment: string; counts24h: Record<string, number>; webhookBacklogCount: number; recentEvents: { id: string; category: string; severity: string; message: string; createdAt: string }[] }
type Reload = () => Promise<void>;
const send = async (url: string, method: string, body?: unknown) => { const r = await fetch(url, { method, headers: { "Content-Type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) }), j = (await r.json().catch(() => ({}))) as { error?: string }; if (!r.ok) throw new Error(j.error ?? "Please try again."); };

const ROLE: Record<string, [string, string]> = {
  platform_super_admin: ["Super admin", "Everything, like you"], platform_operations: ["Operations", "Events, organisers, cities, support. No money, no customers' phone numbers"], support_agent: ["Customer support", "Support cases and refund requests"], finance_ops: ["Accounts", "Sales numbers, ads, settlements"]
};
const roleName = (r: string) => ROLE[r]?.[0] ?? r.replace(/_/g, " ").replace(/^./, (x) => x.toUpperCase());
type User = Overview["users"][number];
function UserPanel({ u, close, reload }: { u: User; close: () => void; reload: Reload }) {
  const [role, setRole] = useState("platform_operations"), [all, setAll] = useState(false), list = all ? ALL_ROLES.filter((r) => r !== "attendee") : Object.keys(ROLE);
  return (
    <Panel title={<>{u.fullName}<span className={`block text-sm font-medium ${ink}`}>{u.phone ?? u.email ?? u.id}</span></>} close={close}>
      <h3 className="font-extrabold">Powers now</h3>
      {u.assignments.length ? <ul className="mt-2 space-y-2">{u.assignments.map((a) => <li key={a.id} className="flex items-center justify-between gap-3 rounded-2xl bg-[#f6f7fb] p-3 text-sm"><span><b>{roleName(a.role)}</b>{a.organizationId ? <span className={`block text-xs ${ink}`}>for one organiser only</span> : null}</span><span className="w-28 shrink-0"><Do quiet run={async () => { if (!window.confirm(`Take away “${roleName(a.role)}” from ${u.fullName}?`)) return; await send(`/api/admin/roles?assignmentId=${encodeURIComponent(a.id)}`, "DELETE"); await reload(); close(); }}>Remove</Do></span></li>)}</ul> : <p className={`mt-2 text-sm ${ink}`}>None. This person is a normal visitor.</p>}
      <h3 className="mt-6 font-extrabold">Give a power</h3>
      <div className="mt-2 space-y-2" role="radiogroup" aria-label="Role">{list.map((r) => <label key={r} className={`flex cursor-pointer items-start gap-3 rounded-2xl border p-3 text-sm ${role === r ? "border-[#1f4fe0] bg-[#f5f8ff]" : "border-[#e4e6f0]"}`}><input type="radio" name="role" className="mt-1" checked={role === r} onChange={() => setRole(r)} /><span><b>{roleName(r)}</b>{ROLE[r] ? <span className={`block ${ink}`}>{ROLE[r]![1]}</span> : null}</span></label>)}</div>
      {!all ? <button type="button" onClick={() => setAll(true)} className="mt-2 min-h-10 text-sm font-bold text-[#1f4fe0]">Show all roles</button> : null}
      <div className="mt-3"><Do run={async () => { if (role === "platform_super_admin" && !window.confirm(`Give ${u.fullName} every power, also money and customers?`)) return; await send("/api/admin/roles", "POST", { userId: u.id, role }); await reload(); close(); }}>Give “{roleName(role)}”</Do></div>
      <h3 className="mt-6 font-extrabold">Account</h3><div className="mt-2"><Do quiet run={async () => { const stop = u.status === "ACTIVE"; if (stop && !window.confirm(`Block ${u.fullName}? They cannot log in any more.`)) return; await send("/api/admin/moderate", "POST", { targetType: "user", targetId: u.id, decision: stop ? "SUSPEND" : "ACTIVATE", note: "Super admin" }); await reload(); close(); }}>{u.status === "ACTIVE" ? "Block this account" : "Open this account again"}</Do></div>
    </Panel>
  );
}
export function Team({ o, reload }: { o: Overview; reload: Reload }) {
  const [at, setAt] = useState<User | null>(null), staff = (u: User) => u.assignments.some((a) => a.role !== "attendee" && !a.organizationId), [f, setF] = useState<"staff" | "all">("staff"), rows = f === "staff" ? o.users.filter(staff) : o.users;
  return <Card title="People with a login" note="For people who work here, not only look. A new person first logs in once with WhatsApp (LOGIN). Then you find them under Everybody and give them a power."><div className="mb-3"><Pick label="Who" value={f} set={setF} items={[["staff", "Team"], ["all", `Everybody ${o.users.length}`]]} /></div><List key={f} rows={rows} id={(u) => u.id} step={10} open={setAt} search={(u) => `${u.fullName} ${u.phone} ${u.email}`} empty="Nobody here yet." cols={[{ name: "Person", main: true, get: (u) => <>{u.fullName}<span className={`block text-xs font-medium ${ink}`}>{u.phone ?? u.email}</span></> }, { name: "Powers", left: true, get: (u) => u.assignments.length ? [...new Set(u.assignments.map((a) => roleName(a.role)))].join(", ") : "Visitor" }, { name: "Account", get: (u) => <Chip tone={u.status === "ACTIVE" ? "good" : "bad"}>{u.status === "ACTIVE" ? "Open" : "Blocked"}</Chip> }]} />{at ? <UserPanel u={at} close={() => setAt(null)} reload={reload} /> : null}</Card>;
}

/** The activity log in plain words. */
const SAID: Record<string, string> = { AI_ON: "Switched the WhatsApp AI on", AI_OFF: "Switched the WhatsApp AI off", CHAT_AI_ON: "AI answers this customer again", CHAT_AI_OFF: "AI is quiet for this customer", CHAT_REPLY: "Wrote to a customer", COST_ADDED: "Added a cost", COST_ENDED: "Ended a monthly cost", COST_DELETED: "Deleted a cost", LINK_INVESTOR: "Gave an investor a link", LINK_TEAM: "Gave the team a link", LINK_CLOSE: "Closed a private link", LINK_OPEN: "Opened a private link again", LINK_DELETE: "Deleted a private link", EVENT_ON: "Put an event back on sale", EVENT_OFF: "Stopped an event", EVENT_CREATED: "New event", ASSIGN_ROLE: "Gave someone a power", REVOKE_ROLE: "Took a power away", ORGANISER_APPROVE: "Approved an organiser", ORGANISER_REJECT: "Sent an organiser back", ORGANISER_SUSPEND: "Stopped an organiser", ORGANISER_VERIFICATION_SUBMITTED: "Organiser sent his papers", PLATFORM_CREATORS_VIEWED: "Opened the creators list" };
const act = (s: string) => SAID[s.replace(/[\s.:-]+/g, "_").toUpperCase()] ?? s.replace(/_/g, " ").toLowerCase().replace(/^./, (x) => x.toUpperCase());
type Sub = "log" | "support" | "site" | "cities" | "creators" | "health";
export function Settings({ o, reload }: { o: Overview; reload: Reload }) {
  const [sub, setSub] = useState<Sub>("log"), ops = useData<Ops>(sub === "health" ? "/api/admin/ops" : null), [title, setTitle] = useState(""), [body, setBody] = useState(""), [to, setTo] = useState("USER"), [city, setCity] = useState({ slug: "", name: "", state: "" });
  const open = o.supportCases.filter((c) => c.status !== "RESOLVED").length + o.refunds.filter((r) => r.status === "REQUESTED" || r.status === "APPROVED").length;
  return (
    <div className="space-y-4">
      <Pick<Sub> label="Part" value={sub} set={setSub} items={[["log", "Activity log"], ["support", `Support${open ? ` ${open}` : ""}`], ["site", "Website"], ["cities", "Cities"], ["creators", "Creators"], ["health", "System health"]]} />
      {sub === "log" ? <Card title="Activity log" note="Who did what. Nobody can change this list."><List rows={o.auditLogs} id={(a) => a.id} step={12} search={(a) => `${a.action} ${a.targetType} ${a.targetId} ${a.actorEmail} ${a.actorRole}`} empty="Nothing recorded yet." cols={[{ name: "Action", main: true, get: (a) => act(a.action) }, { name: "On", left: true, get: (a) => <span className="break-all">{/^(usr|org|evt)_|^platform/.test(a.targetId) ? a.targetType.replace(/[_.]/g, " ") : `${a.targetType.replace(/[_.]/g, " ")} ${a.targetId.replace(/-/g, " ")}`}</span> }, { name: "By", left: true, get: (a) => a.actorEmail?.includes("@") ? a.actorEmail : roleName(a.actorRole ?? "") }, { name: "Time", get: (a) => day(a.createdAt) }]} /></Card> : null}
      {sub === "support" ? <Grid>
        <Card title="Support cases"><List rows={o.supportCases} id={(c) => c.id} step={6} empty="No support cases." cols={[{ name: "Case", main: true, get: (c) => <>{c.subject}<span className={`block text-xs font-medium ${ink}`}>{c.notes.at(-1)?.text}</span></> }, { name: "State", get: (c) => c.status === "RESOLVED" ? <Chip tone="good">Solved</Chip> : <Do quiet run={async () => { await send("/api/support", "PATCH", { id: c.id, status: "RESOLVED", note: "Solved by the super admin" }); await reload(); }}>Mark solved</Do> }]} /></Card>
        <Card title="Older refund requests" note="Refunds for WhatsApp orders are under Money."><List rows={o.refunds} id={(r) => r.id} step={6} empty="No refund requests." cols={[{ name: "Booking", main: true, get: (r) => <>{r.bookingId}<span className={`block text-xs font-medium ${ink}`}>{r.reason}</span></> }, { name: "Amount", get: (r) => rs(r.amountInr) }, { name: "State", get: (r) => r.status === "APPROVED" || r.status === "REQUESTED" ? <Do quiet run={async () => { if (!window.confirm("Did you already send this money back?")) return; await send(`/api/refunds/${encodeURIComponent(r.id)}`, "PATCH", { status: "PROCESSED", resolutionNote: "Paid back by the super admin" }); await reload(); }}>Paid back</Do> : act(r.status) }]} /></Card>
      </Grid> : null}
      {sub === "site" ? <Grid>
        <Card title="Message inside the website" note="Shows in the notifications of people who are logged in. It is not a WhatsApp message."><div className="space-y-3"><Pick label="To" value={to} set={setTo} items={[["USER", "Visitors"], ["ORGANISER", "Organisers"], ["STAFF", "Team"]]} /><Field label="Title"><input className={inputCls} value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} /></Field><Field label="Message"><textarea className={`${inputCls} py-2`} rows={3} maxLength={800} value={body} onChange={(e) => setBody(e.target.value)} /></Field><Do disabled={!title.trim() || !body.trim()} run={async () => { await send("/api/admin/notifications", "POST", { audience: to, title, body, kind: "SYSTEM" }); setTitle(""); setBody(""); return "Published."; }}>Publish</Do></div></Card>
        <Card title="Website functions" note="Switches of the older parts of the site."><List rows={o.featureFlags} id={(f) => f.key} step={8} empty="No switches." cols={[{ name: "Function", main: true, get: (f) => <>{act(f.key)}<span className={`block text-xs font-medium ${ink}`}>{f.description}</span></> }, { name: "State", get: (f) => <Do quiet run={async () => { await send("/api/admin/flags", "POST", { key: f.key, enabled: !f.enabled }); await reload(); }}>{f.enabled ? "On" : "Off"}</Do> }]} /></Card>
      </Grid> : null}
      {sub === "cities" ? <Grid>
        <Card title="Add a city"><div className="space-y-3"><Field label="City name"><input className={inputCls} value={city.name} onChange={(e) => setCity({ ...city, name: e.target.value, slug: e.target.value.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") })} /></Field><Field label="State"><input className={inputCls} value={city.state} onChange={(e) => setCity({ ...city, state: e.target.value })} /></Field><Do disabled={city.slug.length < 2 || city.state.trim().length < 2} run={async () => { await send("/api/admin/cities", "POST", { ...city, isPopular: false }); setCity({ slug: "", name: "", state: "" }); await reload(); return "City saved."; }}>Save city</Do></div></Card>
        <Card title="Cities with events"><List rows={o.cities.filter((c) => c.isPopular)} id={(c) => c.slug} step={10} empty="No cities." cols={[{ name: "City", main: true, get: (c) => c.name }, { name: "State", get: (c) => c.state ?? "–" }]} /></Card>
      </Grid> : null}
      {sub === "creators" ? <div className="[&_table]:text-xs"><AdminCreatorsTable /></div> : null}
      {sub === "health" ? (!ops.data ? <Wait state={ops.state} reload={ops.reload} /> : <>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4"><Tile label="System" value={ops.data.healthy ? "Healthy" : "Check"} /><Tile label="Database" value={ops.data.dbConnected ? `${ops.data.dbLatencyMs ?? 0} ms` : "Not connected"} sub="time for one answer" /><Tile label="Errors in 24 hours" value={num(Object.values(ops.data.counts24h ?? {}).reduce((a, x) => a + x, 0))} /><Tile label="Waiting jobs" value={num(ops.data.webhookBacklogCount)} /></div>
        <Card title="Newest system events"><List rows={ops.data.recentEvents ?? []} id={(e) => e.id} step={8} empty="No problems recorded." cols={[{ name: "What", main: true, get: (e) => e.message }, { name: "Kind", left: true, get: (e) => act(e.category) }, { name: "Time", get: (e) => day(e.createdAt) }]} /></Card>
      </>) : null}
    </div>
  );
}
