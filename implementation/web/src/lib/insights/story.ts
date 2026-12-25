import { getCounter, getShopBridge } from "../marketplace/bridge.ts";
import { cleanSource, sourceName } from "./ads.ts";

export interface StoryStep { at: string; text: string; tone: "" | "good" | "bad" }
export interface Story { from: string; city: string; phone: string; seconds: number | null; pages: number; load: number | null; back: boolean; steps: StoryStep[] }
const ASK: Record<string, string> = { name: "the name is missing", age: "the age is missing", under21: "under 21", number: "the WhatsApp number is missing or wrong", gender: "the gender is missing", shop: "the night was closed, sold out or the price changed" };
const FIELD: Record<string, string> = { name: "name", age: "age", number: "WhatsApp number", gender: "gender" };
const time = (n: number) => (n < 60 ? `${n} seconds` : `${Math.floor(n / 60)} min${n % 60 ? ` ${n % 60} s` : ""}`);

/** A visitor's day as sentences. */
export async function getStory(day: string, id: string, host: string | null): Promise<Story | null> {
  const web = getCounter(host), shop = getShopBridge(); if (!web) return null;
  const [{ visit, steps }, list] = await Promise.all([web.story(day, id), shop?.list() ?? []]); if (!visit) return null;
  const name = (p: string) => { const s = /^\/events\/([a-z0-9-]+)$/.exec(p)?.[1]; return s ? `“${list.find((x) => x.slug === s)?.name ?? s.replace(/-/g, " ")}”` : p === "/" ? "the home page" : p === "/events" ? "the event list" : `the page ${p}`; };
  const night = (p: string, x: string) => list.find((e) => p === `/events/${e.slug}`)?.nights?.find((n) => n.id === x)?.d ?? x.replace(/:.*/, ""), from = sourceName(cleanSource(visit.s));
  const text = ([, e, p, x, y]: (string | number)[]): [string, StoryStep["tone"]] | null => {
    const page = String(p ?? ""), v = String(x ?? "");
    switch (e) {
      case "view": return [`Opened ${name(page)}`, ""];
      case "tap": return [v.startsWith("event ") ? `Tapped the event ${name(`/events/${v.slice(6)}`)}` : `Tapped “${v}”`, ""];
      case "stay": return [`Stayed ${time(Number(x))}${Number(y) ? `, saw ${Number(y)}% of the page` : ""}`, ""];
      case "form": return ["Tapped Book now", "good"];
      case "field": return [`Started the ${FIELD[v] ?? v}`, ""];
      case "err": return [`The form stopped them: ${ASK[v] ?? v}`, "bad"];
      case "night": return [`Chose the night ${night(page, v)}`, ""];
      case "qty": return [`Chose ${v} ${v === "1" ? "pass" : "passes"}`, ""];
      case "wa": return ["Went to WhatsApp", "good"];
      case "order": return [`Finished the form, order ${v}`, "good"];
      case "back": return ["Came back to the page", ""];
      default: return null;
    }
  };
  const out = steps.map((s) => { const t = text(s); return t ? { at: new Date(Number(s[0])).toISOString(), text: t[0], tone: t[1] } : null; }).filter((s): s is StoryStep => Boolean(s)).sort((a, b) => a.at.localeCompare(b.at));
  if (!out.length) out.push(...visit.p.map((p) => ({ at: new Date(visit.t).toISOString(), text: `Opened ${name(p)}`, tone: "" as const })), ...(visit.f ? [{ at: new Date(visit.l).toISOString(), text: "Tapped Book now", tone: "good" as const }] : []));
  return { from, city: visit.ct || "Unknown", phone: visit.dv, seconds: visit.m ? visit.a ?? 0 : null, pages: visit.n, load: visit.ld ? visit.ld / 1000 : null, back: Boolean(visit.r), steps: out };
}
