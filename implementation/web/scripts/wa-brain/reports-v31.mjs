/**
 * Release v31 of the WhatsApp assistant, on top of the brain (v30): knows when somebody says the app is broken or reports a fraud,
 * passes it to the team (it shows in the reports), and can take over the owner's new phone number.
 * node reports-v31.mjs live.mjs out.mjs
 */
import { readFileSync, writeFileSync } from "node:fs";
export const REPLACE = [
  ["  async setting(k, v) {\n", `  async setOwner(old, next) {
    const c = await this.env.BOT.get("config", "json");
    if (!c || !/^91[6-9]\\d{9}$/.test(next)) return false;
    if (c.owner !== old) return true; // the assistant listens to another number of the owner: nothing to change
    c.owner = next;
    await this.env.BOT.put("config", JSON.stringify(c));
    return true;
  }
  async setting(k, v) {
`]
];
export function patch(source, oldBrain, newBrain) {
  let s = source; const swap = (from, to) => { const n = s.split(from).length - 1; if (n !== 1) throw new Error(`Found ${n} times, expected once: ${from.slice(0, 80)}`); s = s.replace(from, () => to); };
  for (const [a, b] of REPLACE) swap(a, b); swap(oldBrain.trim(), newBrain.trim()); return s;
}
if (process.argv[2]) { const [, , live, out, oldB] = process.argv; writeFileSync(out, patch(readFileSync(live, "utf8"), readFileSync(oldB, "utf8"), readFileSync(new URL("./brain.mjs", import.meta.url), "utf8"))); }
