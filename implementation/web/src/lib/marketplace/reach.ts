import { db } from "./organisers.ts";
import { reachFrom, type ReachBase } from "./score.ts";
/** Counted by the autopilot in each round, read by the event form. */
export async function reachBase(): Promise<ReachBase> { try { const v = (await (await db()).query("SELECT value FROM market_settings WHERE key = 'reach_base'")).rows[0]?.value; return v ? (JSON.parse(v) as ReachBase) : null; } catch { return null; } }
export async function saveReach(l: { city: string; cat: string; visitors: number }[]): Promise<void> { await (await db()).query("INSERT INTO market_settings (key, value) VALUES ('reach_base',$1) ON CONFLICT (key) DO UPDATE SET value = $1", [JSON.stringify({ at: new Date().toISOString(), by: reachFrom(l) })]); }
