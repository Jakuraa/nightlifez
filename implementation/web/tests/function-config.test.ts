/**
 * Fix 11 (perf/zero-cost-browsing): functions stop at 10s unless a route has a reason to run
 * longer (bulk exports/imports and sends, cron, SMS with a 12s provider timeout, payment
 * webhooks). Memory is not set (unchanged; nothing was measured to justify a change).
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const WEB = fileURLToPath(new URL("..", import.meta.url));
const cfg = JSON.parse(fs.readFileSync(path.join(WEB, "vercel.json"), "utf8")) as {
  regions: string[];
  crons: { path: string }[];
  functions: Record<string, { maxDuration?: number; memory?: number }>;
};

/** Glob subset used in vercel.json: "*" = one segment, "**" = any depth. */
function globToRegExp(glob: string): RegExp {
  const body = glob
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*\*\/?/g, "\u0000")
    .replace(/\*/g, "[^/]+")
    .replace(/\u0000/g, "(?:.*/)?");
  return new RegExp(`^${body}$`);
}

/** Vercel applies the first matching pattern (more specific patterns first). */
function maxDurationFor(file: string): number | undefined {
  for (const [glob, conf] of Object.entries(cfg.functions)) if (globToRegExp(glob).test(file)) return conf.maxDuration;
  return undefined;
}

test("every pattern points at real files; catch-all is last at 10s; memory untouched", () => {
  const globs = Object.keys(cfg.functions);
  assert.equal(globs[globs.length - 1], "src/app/**/*");
  assert.equal(cfg.functions["src/app/**/*"].maxDuration, 10);
  for (const [glob, conf] of Object.entries(cfg.functions)) {
    assert.equal(conf.memory, undefined, `${glob}: memory unchanged`);
    assert.ok(conf.maxDuration! <= 60, `${glob} <= 60s`);
    if (glob === "src/app/**/*") continue;
    const real = glob.replace(/\*/g, "[id]");
    assert.ok(fs.existsSync(path.join(WEB, real)), `${glob} matches ${real}`);
  }
  assert.deepEqual(cfg.regions, ["sin1"]);
  assert.deepEqual(cfg.crons.map((c) => c.path), ["/api/cron/expire-holds"]);
});

test("routes resolve to the intended limits", () => {
  const cases: [string, number][] = [
    ["src/app/page.tsx", 10],
    ["src/app/events/[slug]/page.tsx", 10],
    ["src/app/events/[slug]/book/page.tsx", 10],
    ["src/app/api/checkout/quote/route.ts", 10],
    ["src/app/api/bookings/[id]/upi-claim/route.ts", 10],
    ["src/app/api/auth/otp/verify/route.ts", 10],
    ["src/app/api/auth/otp/request/route.ts", 30],
    ["src/app/api/webhooks/payments/route.ts", 30],
    ["src/app/api/organiser/customers/export/route.ts", 60],
    ["src/app/api/organiser/events/[id]/guests/export/route.ts", 60],
    ["src/app/api/organiser/events/[id]/guests/import/route.ts", 60],
    ["src/app/api/cron/expire-holds/route.ts", 60]
  ];
  for (const [file, want] of cases) assert.equal(maxDurationFor(file), want, file);
});

test("no route file overrides maxDuration (one source of truth: vercel.json)", () => {
  const offenders: string[] = [];
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(tsx?)$/.test(e.name) && /export const maxDuration\b/.test(fs.readFileSync(p, "utf8"))) offenders.push(path.relative(WEB, p));
    }
  };
  walk(path.join(WEB, "src/app"));
  assert.deepEqual(offenders, []);
});
