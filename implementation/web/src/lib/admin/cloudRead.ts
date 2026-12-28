/**
 * Reads everything about our Cloudflare account that a read-only key can see. No database and no Next.js in here, so it can be tried out anywhere.
 * Only counted numbers: Cloudflare works some statistics out from a sample and says so ("confidence"). Such a number becomes null and the page says that it is not fully counted.
 */
export const ACCOUNT = { id: "73157c419e2ed380bc38cb3bed6607d8", name: "satelinknetwork" };
export type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

export interface Cost { plan: string; price: number | null; periodStart: string | null; periodEnd: string | null; bills: { day: string; usd: number; what: string; status: string }[] | null; unpaid: number | null; usage: { name: string; unit: string; qty: number; usd: number }[] | null; usageTo: string | null }
export interface ZoneDay { day: string; requests: number; bytes: number; cached: number; cachedBytes: number; pages: number; people: number; threats: number }
export interface Attack { at: string; what: string; action: string; host: string; path: string; country: string }
export interface Zone {
  name: string; status: string; since: string | null; days: ZoneDay[] | null; hours: { at: string; requests: number; pages: number; people: number; threats: number }[] | null;
  countries: { name: string; requests: number; threats: number }[]; answers: { code: number; requests: number }[]; browsers: { name: string; pages: number }[];
  attacks: { total: number | null; last: Attack[]; rules: { name: string; action: string; n: number }[]; countries: { name: string; n: number }[] } | null;
  dns: { type: string; name: string; to: string; proxied: boolean; changed: string }[] | null; certs: { hosts: string; status: string; ends: string | null; by: string }[] | null;
  mail: { on: boolean; rules: { from: string; to: string; on: boolean }[] } | null; safe: { name: string; value: string }[];
}
export interface Program { id: string; created: string; changed: string; by: string; hosts: string[]; crons: string[]; uses: { type: string; name: string }[]; builds: { at: string; ok: string; secs: number | null; branch: string; said: string }[] }
export interface Store { kind: string; name: string; used: string[]; bytes: number | null; items: number | null }
export interface Move { at: string; what: string; who: string; how: string; thing: string; ok: boolean; self: boolean }
export interface KeyRow { name: string; status: string; used: string | null; ends: string | null; rights: string; change: boolean }
export interface CloudData {
  cost: Cost; zones: Zone[]; programs: Program[]; stores: Store[]; ai: { model: string; day: string; runs: number | null; neurons: number | null }[] | null; browser: { day: string; ms: number | null }[] | null; buildMins: { day: string; mins: number | null }[] | null; outside: { host: string; n: number | null }[] | null;
  registered: { name: string; ends: string; renews: boolean; locked: boolean }[] | null; tips: { what: string; about: string; level: string; since: string }[] | null; people: { mail: string; role: string; twoStep: boolean; ok: boolean }[] | null; keys: KeyRow[] | null; log: Move[] | null; missing: string[];
}

export class CloudError extends Error { readonly status: number; constructor(message: string, status: number) { super(message); this.status = status; } }
export async function ask<T>(api: Fetcher, key: string, path: string, body?: unknown): Promise<T> {
  // "manual": Cloudflare's own servers do not know redirect "error". A redirect is not an answer for us, so it ends as an error below.
  const r = await api(`https://api.cloudflare.com/client/v4${path}`, { method: body ? "POST" : "GET", redirect: "manual", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(25_000) }), j = (await r.json().catch(() => ({}))) as { result?: T; data?: T; errors?: { message?: string; code?: number }[] | null };
  if (!r.ok || j.errors?.length) { const e = j.errors?.[0]; throw new CloudError(`${e?.message ?? "no reason given"} (${e?.code ?? r.status})`.slice(0, 200), r.status); } return (j.result ?? j.data) as T;
}
const seen = (p: string) => /\bread\b/i.test(p) && !/write|edit|admin|revoke|purge/i.test(p);
interface Token { id?: string; name?: string; status?: string; last_used_on?: string; expires_on?: string; policies?: { permission_groups?: { name?: string }[] }[] }
const rightsOf = (t: Token) => [...new Set((t.policies ?? []).flatMap((p) => p.permission_groups ?? []).map((g) => g.name ?? ""))].filter(Boolean);
/** Is the key alive, and can it only look? `change` names the rights that are too much, null means Cloudflare did not let us check. */
export async function checkKey(api: Fetcher, key: string): Promise<{ change: string[] | null }> {
  const me = await ask<{ id: string; status: string }>(api, key, "/user/tokens/verify").catch((e) => ask<{ id: string; status: string }>(api, key, `/accounts/${ACCOUNT.id}/tokens/verify`).catch(() => { throw e; }));
  if (me.status !== "active") throw new CloudError(`the key is ${me.status}`, 401);
  const t = await ask<Token>(api, key, `/user/tokens/${me.id}`).catch(() => ask<Token>(api, key, `/accounts/${ACCOUNT.id}/tokens/${me.id}`)).catch(() => null), r = t ? rightsOf(t) : [];
  return { change: r.length ? r.filter((x) => !seen(x)) : null };
}

type Conf = { lower: number; upper: number } | undefined;
const sure = (n: number, c: Conf) => (c && c.lower === c.upper ? n : null), num = (v: unknown) => Number(v ?? 0), day = (d: Date) => d.toISOString().slice(0, 10), words = (s: string) => s.replace(/([a-z])([A-Z])/g, (_, a: string, b: string) => `${a} ${b.toLowerCase()}`).replace(/[_-]+/g, " ").replace(/^./, (c) => c.toUpperCase());
const top = <K extends string | number>(m: Map<K, number>) => [...m.entries()].sort((a, b) => b[1] - a[1]), add = <K,>(m: Map<K, number>, k: K, n: number) => m.set(k, (m.get(k) ?? 0) + n);

export async function readCloud(api: Fetcher, key: string, now = new Date()): Promise<CloudData> {
  const A = `/accounts/${ACCOUNT.id}`, missing = new Set<string>(), back = (d: number) => new Date(now.getTime() - d * 864e5), from = day(back(29)), week = back(7).toISOString();
  const get = async <T,>(what: string, path: string, body?: unknown): Promise<T | null> => { try { return await ask<T>(api, key, path, body); } catch (e) { if (what) missing.add(what); console.error("[cloudflare]", what || path, e instanceof Error ? e.message : e); return null; } };
  const of = async <T,>(what: string, kind: "accounts" | "zones", id: string, q: string): Promise<T[] | null> => ((await get<{ viewer?: Record<string, { x?: T[] }[]> }>(what, "/graphql", { query: `{viewer{${kind}(filter:{${kind === "zones" ? "zoneTag" : "accountTag"}:"${id}"}){x:${q}}}}` }))?.viewer?.[kind]?.[0]?.x ?? null);

  const readCost = async (): Promise<Cost> => {
    interface Metered { ServiceName?: string; ServiceFamilyName?: string; ConsumedQuantity?: number; ConsumedUnit?: string; PricingUnit?: string; ContractedCost?: number; ChargePeriodEnd?: string }
    const [subs, hist, unpaid, metered] = await Promise.all([get<{ price?: number; state?: string; current_period_start?: string; current_period_end?: string; rate_plan?: { id?: string; public_name?: string } }[]>("Plans", `${A}/subscriptions`), get<{ occurred_at?: string; amount?: number; description?: string; type?: string; status?: string; action?: string }[]>("Bills", `${A}/billing/history?per_page=50`), get<{ invoices?: { amount_to_pay?: number }[] }>("Unpaid bills", `${A}/billing/unpaid-invoice`), get<Metered[]>("Metered use", `${A}/billable-usage`)]);
    // what Cloudflare meters for the bill, from the first day of this bill month
    const sums = new Map<string, NonNullable<Cost["usage"]>[number]>(); let to = "";
    for (const m of Array.isArray(metered) ? metered : []) { const name = m.ServiceName || m.ServiceFamilyName || "Other", unit = m.ConsumedUnit || (m.PricingUnit === "Count" ? "" : m.PricingUnit) || "", k = `${name}|${unit}`, x = sums.get(k) ?? { name, unit, qty: 0, usd: 0 }; x.qty += num(m.ConsumedQuantity); x.usd += num(m.ContractedCost); sums.set(k, x); if ((m.ChargePeriodEnd ?? "") > to) to = m.ChargePeriodEnd!; }
    const live = (subs ?? []).filter((s) => !/cancel|expired|failed/i.test(s.state ?? "")), work = live.find((s) => /workers/i.test(`${s.rate_plan?.id} ${s.rate_plan?.public_name}`)) ?? live.find((s) => s.current_period_end);
    return { plan: live.map((s) => s.rate_plan?.public_name ?? s.rate_plan?.id ?? "Plan").join(", ") || (subs ? "Free" : ""), price: subs ? live.reduce((a, s) => a + num(s.price), 0) : null, periodStart: work?.current_period_start ?? null, periodEnd: work?.current_period_end ?? null, unpaid: unpaid ? (unpaid.invoices ?? []).reduce((a, i) => a + num(i.amount_to_pay), 0) : null, bills: hist ? hist.map((h) => ({ day: String(h.occurred_at ?? "").slice(0, 10), usd: num(h.amount), what: String(h.description || h.action || h.type || "Bill").slice(0, 90), status: String(h.status ?? "") })) : null, usage: Array.isArray(metered) ? [...sums.values()].sort((a, b) => b.usd - a.usd || a.name.localeCompare(b.name)) : null, usageTo: to || null };
  };

  const readZone = async (z: { id: string; name: string; status: string; activated_on?: string }): Promise<Zone> => {
    type Day = { dimensions: { date: string }; sum: { requests: number; bytes: number; cachedRequests: number; cachedBytes: number; pageViews: number; threats: number; countryMap: { clientCountryName: string; requests: number; threats: number }[]; responseStatusMap: { edgeResponseStatus: number; requests: number }[]; browserMap: { uaBrowserFamily: string; pageViews: number }[] }; uniq: { uniques: number } };
    const Z = `/zones/${z.id}`, [d, h, f, dns, ssl, er, rules, ...set] = await Promise.all([
      of<Day>("Visitors", "zones", z.id, `httpRequests1dGroups(limit:31,filter:{date_geq:"${from}"},orderBy:[date_ASC]){dimensions{date}sum{requests bytes cachedRequests cachedBytes pageViews threats countryMap{clientCountryName requests threats}responseStatusMap{edgeResponseStatus requests}browserMap{uaBrowserFamily pageViews}}uniq{uniques}}`),
      of<{ dimensions: { datetime: string }; sum: { requests: number; pageViews: number; threats: number }; uniq: { uniques: number } }>("Visitors", "zones", z.id, `httpRequests1hGroups(limit:30,filter:{datetime_geq:"${back(1).toISOString()}"},orderBy:[datetime_ASC]){dimensions{datetime}sum{requests pageViews threats}uniq{uniques}}`),
      of<{ action: string; source: string; clientCountryName: string; clientRequestPath: string; clientRequestHTTPHost: string; datetime: string; description: string; sampleInterval: number }>("Blocked attacks", "zones", z.id, `firewallEventsAdaptive(limit:5000,filter:{datetime_geq:"${week}"},orderBy:[datetime_DESC]){action source clientCountryName clientRequestPath clientRequestHTTPHost datetime description sampleInterval}`),
      get<{ type: string; name: string; content?: string; proxied?: boolean; modified_on: string }[]>("DNS records", `${Z}/dns_records?per_page=200`), get<{ hosts?: string[]; status: string; certificates?: { expires_on?: string; issuer?: string }[] }[]>("Certificates", `${Z}/ssl/certificate_packs?status=all&per_page=50`),
      get<{ enabled?: boolean }>("", `${Z}/email/routing`), get<{ enabled?: boolean; matchers?: { type: string; value?: string }[]; actions?: { type: string; value?: string[] }[] }[]>("", `${Z}/email/routing/rules`),
      ...["ssl", "always_use_https", "min_tls_version", "security_level"].map((s) => get<{ value?: string }>("Safety settings", `${Z}/settings/${s}`)), get<{ status?: string }>("", `${Z}/dnssec`),
    ]);
    const land = new Map<string, number>(), bad = new Map<string, number>(), code = new Map<number, number>(), br = new Map<string, number>();
    for (const x of d ?? []) { for (const c of x.sum.countryMap ?? []) { add(land, c.clientCountryName, c.requests); add(bad, c.clientCountryName, c.threats); } for (const c of x.sum.responseStatusMap ?? []) add(code, c.edgeResponseStatus, c.requests); for (const c of x.sum.browserMap ?? []) add(br, c.uaBrowserFamily, c.pageViews); }
    const rule = new Map<string, number>(), where = new Map<string, number>(); for (const x of f ?? []) { add(rule, `${x.description || words(x.source)}|${x.action}`, 1); add(where, x.clientCountryName, 1); }
    return {
      name: z.name, status: z.status, since: z.activated_on ?? null, days: d?.map((x) => ({ day: x.dimensions.date, requests: x.sum.requests, bytes: x.sum.bytes, cached: x.sum.cachedRequests, cachedBytes: x.sum.cachedBytes, pages: x.sum.pageViews, people: x.uniq.uniques, threats: x.sum.threats })) ?? null, hours: h?.map((x) => ({ at: x.dimensions.datetime, requests: x.sum.requests, pages: x.sum.pageViews, people: x.uniq.uniques, threats: x.sum.threats })) ?? null,
      countries: top(land).slice(0, 40).map(([name, requests]) => ({ name, requests, threats: bad.get(name) ?? 0 })), answers: top(code).map(([c, requests]) => ({ code: Number(c), requests })), browsers: top(br).slice(0, 15).map(([name, pages]) => ({ name, pages })),
      attacks: f ? { total: f.length < 5000 && f.every((x) => num(x.sampleInterval) === 1) ? f.length : null, last: f.slice(0, 60).map((x) => ({ at: x.datetime, what: (x.description || words(x.source)).slice(0, 120), action: x.action, host: x.clientRequestHTTPHost.replace(/:\d+$/, ""), path: x.clientRequestPath.slice(0, 90), country: x.clientCountryName })), rules: top(rule).slice(0, 12).map(([k, n]) => ({ name: k.slice(0, k.lastIndexOf("|")).slice(0, 120), action: k.slice(k.lastIndexOf("|") + 1), n })), countries: top(where).slice(0, 12).map(([name, n]) => ({ name, n })) } : null,
      dns: dns?.map((r) => ({ type: r.type, name: r.name, to: String(r.content ?? "").slice(0, 160), proxied: Boolean(r.proxied), changed: r.modified_on })) ?? null, certs: ssl?.map((c) => ({ hosts: (c.hosts ?? []).filter((x, i, l) => l.length < 3 || x !== z.name).join(", "), status: c.status, ends: (c.certificates ?? []).map((x) => x.expires_on).filter((x): x is string => Boolean(x)).sort()[0] ?? null, by: c.certificates?.[0]?.issuer ?? "" })) ?? null,
      mail: er || rules ? { on: Boolean(er?.enabled), rules: (rules ?? []).filter((r) => r.matchers?.[0]?.type !== "all" || r.enabled).map((r) => ({ from: r.matchers?.[0]?.value ?? "every other address", to: r.actions?.flatMap((a) => a.value ?? [a.type]).join(", ") ?? "", on: Boolean(r.enabled) })) } : null,
      safe: (["Encryption", "Always HTTPS", "Oldest TLS version", "Security level", "DNSSEC"] as const).map((name, i) => ({ name, value: String((set[i] as { value?: string; status?: string } | null)?.value ?? (set[i] as { status?: string } | null)?.status ?? "") })).filter((x) => x.value),
    };
  };

  type Script = { id: string; tag?: string; created_on: string; modified_on: string; last_deployed_from?: string };
  type Binding = { type: string; name: string; service?: string; namespace_id?: string; id?: string; bucket_name?: string; queue_name?: string; class_name?: string; script_name?: string };
  const readPrograms = async () => {
    const [list, hosts] = await Promise.all([get<Script[]>("Programs", `${A}/workers/scripts`), get<{ hostname: string; service: string }[]>("Programs", `${A}/workers/domains`)]), names = new Map<string, Set<string>>();
    const programs = await Promise.all((list ?? []).slice(0, 40).map(async (s): Promise<Program> => {
      const [set, cron, builds] = await Promise.all([get<{ bindings?: Binding[] }>("Program settings", `${A}/workers/scripts/${s.id}/settings`), get<{ schedules?: { cron: string }[] }>("Program settings", `${A}/workers/scripts/${s.id}/schedules`), s.tag ? get<{ build_outcome?: string; status: string; created_on: string; running_on?: string; stopped_on?: string; build_trigger_metadata?: { branch?: string; commit_message?: string } }[]>("", `${A}/builds/workers/${s.tag}/builds?per_page=5`) : null]);
      for (const b of set?.bindings ?? []) for (const id of [b.namespace_id, b.id, b.bucket_name, b.queue_name]) if (id) { const k = id.replace(/-/g, ""); names.set(k, (names.get(k) ?? new Set()).add(`${b.script_name ?? s.id}: ${b.name}`)); }
      // names only. The values of settings and secrets never leave Cloudflare
      return { id: s.id, created: s.created_on, changed: s.modified_on, by: s.last_deployed_from ?? "", hosts: (hosts ?? []).filter((h) => h.service === s.id).map((h) => h.hostname), crons: cron?.schedules?.map((c) => c.cron) ?? [], uses: (set?.bindings ?? []).map((b) => ({ type: b.type, name: b.service ? `${b.name}: ${b.service}` : b.name })), builds: (Array.isArray(builds) ? builds : []).map((b) => ({ at: b.created_on, ok: b.build_outcome ?? b.status, secs: b.running_on && b.stopped_on ? Math.round((Date.parse(b.stopped_on) - Date.parse(b.running_on)) / 1000) : null, branch: b.build_trigger_metadata?.branch ?? "", said: String(b.build_trigger_metadata?.commit_message ?? "").split("\n")[0]!.slice(0, 100) })) };
    }));
    return { programs, names };
  };
  type Row<D, M> = { dimensions: D; max: M };
  const latest = <D extends { date: string; namespaceId: string }, M>(l: Row<D, M>[] | null) => { const o = new Map<string, Row<D, M>>(); for (const r of l ?? []) { const k = r.dimensions.namespaceId.replace(/-/g, ""), x = o.get(k); if (!x || x.dimensions.date < r.dimensions.date) o.set(k, r); } return o; };
  const CONF = (s: string) => `confidence(level:0.95){${s}}`;
  type Log = { id: string; action?: { type?: string; description?: string | null; result?: string; time?: string }; actor?: { context?: string; email?: string; token_name?: string; type?: string }; resource?: { product?: string; type?: string; id?: string | null }; zone?: { name?: string } };
  const [cost, zoneList, { programs, names }, kv, objects, spaces, ai, browser, mins, outside, registered, tips, people, keys, log] = await Promise.all([
    readCost(), get<{ id: string; name: string; status: string; activated_on?: string }[]>("Domains", `/zones?account.id=${ACCOUNT.id}&per_page=50`), readPrograms(),
    of<Row<{ date: string; namespaceId: string }, { byteCount: number; keyCount: number }>>("Storage", "accounts", ACCOUNT.id, `kvStorageAdaptiveGroups(limit:1000,filter:{date_geq:"${day(back(6))}"}){max{byteCount keyCount}dimensions{namespaceId date}}`),
    of<Row<{ date: string; namespaceId: string }, { storedBytes: number }>>("Storage", "accounts", ACCOUNT.id, `durableObjectsSqlStorageGroups(limit:1000,filter:{date_geq:"${day(back(6))}"}){max{storedBytes}dimensions{namespaceId date}}`), get<{ id: string; name: string; script?: string; class?: string }[]>("Storage", `${A}/workers/durable_objects/namespaces?per_page=100`),
    of<{ count: number; sum: { totalNeurons: number }; confidence?: { count?: Conf; sum?: { totalNeurons?: Conf } }; dimensions: { date: string; modelId: string } }>("AI", "accounts", ACCOUNT.id, `aiInferenceAdaptiveGroups(limit:1000,filter:{date_geq:"${from}"}){count sum{totalNeurons}${CONF("count{lower upper}sum{totalNeurons{lower upper}}")}dimensions{date modelId}}`),
    of<{ sum: { totalSessionDurationMs: number }; confidence?: { sum?: { totalSessionDurationMs?: Conf } }; dimensions: { date: string } }>("AI", "accounts", ACCOUNT.id, `browserRenderingBrowserTimeUsageAdaptiveGroups(limit:100,filter:{date_geq:"${from}"}){sum{totalSessionDurationMs}${CONF("sum{totalSessionDurationMs{lower upper}}")}dimensions{date}}`),
    of<{ sum: { buildMinutes: number }; confidence?: { sum?: { buildMinutes?: Conf } }; dimensions: { date: string } }>("Releases", "accounts", ACCOUNT.id, `workersBuildsBuildMinutesAdaptiveGroups(limit:100,filter:{date_geq:"${from}"}){sum{buildMinutes}${CONF("sum{buildMinutes{lower upper}}")}dimensions{date}}`),
    of<{ sum: { subrequests: number }; confidence?: { sum?: { subrequests?: Conf } }; dimensions: { hostname: string } }>("Outside services", "accounts", ACCOUNT.id, `workersSubrequestsAdaptiveGroups(limit:1000,filter:{date_geq:"${day(back(6))}"}){sum{subrequests}${CONF("sum{subrequests{lower upper}}")}dimensions{hostname}}`),
    get<{ domain_name: string; expires_at: string; auto_renew: boolean; locked: boolean }[]>("Paid domains", `${A}/registrar/registrations`), get<{ issues?: { issue_class: string; subject: string; severity: string; since: string }[] }>("Safety tips", `${A}/security-center/insights?dismissed=false&per_page=50`),
    get<{ email?: string; status: string; user?: { email?: string; two_factor_authentication_enabled?: boolean }; roles?: { name: string }[] }[]>("People", `${A}/members?per_page=50`), get<Token[]>("Keys", "/user/tokens?per_page=50"),
    get<Log[]>("Activity", `${A}/logs/audit?since=${encodeURIComponent(week)}&before=${encodeURIComponent(now.toISOString())}&limit=500&action_type.not=view`),
  ]);
  const zones = await Promise.all((zoneList ?? []).slice(0, 10).map(readZone)), kvNow = latest(kv), objNow = latest(objects), short = (id: string) => id.slice(0, 8), used = (id: string) => [...(names.get(id) ?? [])].sort();
  const stores: Store[] = [...[...kvNow.entries()].map(([id, r]) => ({ kind: "Key storage", name: used(id)[0] ?? short(id), used: used(id), bytes: r.max.byteCount, items: r.max.keyCount })), ...(spaces ?? []).map((s) => ({ kind: "Object storage with memory", name: `${s.script ?? ""}: ${s.class ?? s.name}`, used: used(s.id), bytes: objNow.get(s.id)?.max.storedBytes ?? null, items: null })), ...programs.flatMap((p) => p.uses.filter((u) => ["r2_bucket", "d1", "queue", "hyperdrive", "vectorize"].includes(u.type)).map((u) => ({ kind: { r2_bucket: "File storage", d1: "Database", queue: "Queue", hyperdrive: "Database connection", vectorize: "Search index" }[u.type]!, name: `${p.id}: ${u.name}`, used: [p.id], bytes: null, items: null })))].sort((a, b) => (b.bytes ?? -1) - (a.bytes ?? -1));
  return {
    cost, zones, programs: programs.sort((a, b) => b.changed.localeCompare(a.changed)), stores,
    ai: ai?.map((r) => ({ model: r.dimensions.modelId.replace(/^@cf\//, ""), day: r.dimensions.date, runs: sure(r.count, r.confidence?.count), neurons: sure(r.sum.totalNeurons, r.confidence?.sum?.totalNeurons) })).sort((a, b) => b.day.localeCompare(a.day)) ?? null,
    browser: browser?.map((r) => ({ day: r.dimensions.date, ms: sure(r.sum.totalSessionDurationMs, r.confidence?.sum?.totalSessionDurationMs) })).sort((a, b) => a.day.localeCompare(b.day)) ?? null, buildMins: mins?.map((r) => ({ day: r.dimensions.date, mins: sure(r.sum.buildMinutes, r.confidence?.sum?.buildMinutes) })).sort((a, b) => a.day.localeCompare(b.day)) ?? null,
    outside: outside?.filter((r) => r.dimensions.hostname).map((r) => ({ host: r.dimensions.hostname, n: sure(r.sum.subrequests, r.confidence?.sum?.subrequests) })).sort((a, b) => (b.n ?? 1e12) - (a.n ?? 1e12)).slice(0, 60) ?? null,
    registered: registered?.map((r) => ({ name: r.domain_name, ends: r.expires_at, renews: r.auto_renew, locked: r.locked })) ?? null, tips: tips?.issues?.map((t) => ({ what: words(t.issue_class), about: t.subject, level: words(t.severity), since: t.since })) ?? null,
    people: people?.map((p) => ({ mail: p.user?.email ?? p.email ?? "", role: p.roles?.map((r) => r.name.split(" - ")[0]).join(", ") ?? "", twoStep: Boolean(p.user?.two_factor_authentication_enabled), ok: p.status === "accepted" })) ?? null,
    keys: keys?.map((t) => { const r = rightsOf(t), w = r.filter((x) => !seen(x)); return { name: t.name ?? "", status: t.status ?? "", used: t.last_used_on ?? null, ends: t.expires_on ?? null, rights: (w.length ? w : r).slice(0, 6).join(", "), change: w.length > 0 }; }) ?? null,
    log: log?.map((l) => ({ at: l.action?.time ?? "", what: l.action?.description || `${words(l.action?.type ?? "change")} ${(l.resource?.type ?? "").replace(/[._]/g, " ")}`.trim(), who: l.actor?.email ?? "", how: { dash: "Dashboard", oauth: "Connected app", api_token: "Key", api_key: "Key" }[l.actor?.context ?? ""] ?? l.actor?.context ?? "", thing: [l.zone?.name, l.resource?.id && !/^[0-9a-f-]{32,36}$/.test(l.resource.id) ? l.resource.id : l.resource?.product].filter(Boolean).join(", ").slice(0, 120), ok: l.action?.result !== "failure", self: !l.actor?.email })) ?? null,
    missing: [...missing],
  };
}
