import test from "node:test";
import assert from "node:assert/strict";
import { REPLACE, patch } from "../scripts/cf-prod/bot-ads-v27.mjs";

test("the ads patch needs every place exactly once", () => {
  const live = (REPLACE as { from: string }[]).map((r) => r.from).join("\n");
  const out = patch(live); assert.ok(out.includes("done.likes") && out.includes("slice(0, 700)") && !out.includes("done.city;"));
  assert.throws(() => patch(live + live), /expected once/); assert.throws(() => patch("something else"), /Found 0 times/);
});
