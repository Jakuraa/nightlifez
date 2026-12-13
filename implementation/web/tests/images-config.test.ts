/**
 * Fix 9 (perf/zero-cost-browsing): image transformations stay at zero for static art, and the
 * optimizer (if ever used) is configured for few, long-lived transformations.
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const WEB = fileURLToPath(new URL("..", import.meta.url));

function tsx(dir: string): string[] {
  const out: string[] = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...tsx(p));
    else if (/\.tsx?$/.test(e.name)) out.push(p);
  }
  return out;
}

test("images config: year-long optimizer cache, restricted sizes, one format", () => {
  const cfg = fs.readFileSync(path.join(WEB, "next.config.ts"), "utf8");
  assert.match(cfg, /minimumCacheTTL: 31536000/);
  assert.match(cfg, /deviceSizes: \[640, 1080, 1920\]/);
  assert.match(cfg, /imageSizes: \[64, 128, 256\]/);
  assert.match(cfg, /formats: \["image\/webp"\]/);
  assert.match(cfg, /"\/art\/:path\*", "\/brand\/:path\*", "\/icons\/:path\*"/);
  assert.match(cfg, /public, max-age=86400, stale-while-revalidate=604800/);
});

test("static art is never sent through the image optimizer", () => {
  const offenders: string[] = [];
  for (const f of tsx(path.join(WEB, "src"))) {
    const s = fs.readFileSync(f, "utf8");
    if (!/from "next\/image"/.test(s)) continue;
    for (const m of s.matchAll(/<Image\b[\s\S]*?\/?>/g)) {
      const tag = m[0];
      const staticArt = /src=\{?["'`]\/(art|brand|icons)\//.test(tag) || /\.svg["'`]/.test(tag);
      if (staticArt && !/\bunoptimized\b/.test(tag)) offenders.push(`${path.relative(WEB, f)}: ${tag.slice(0, 80)}`);
    }
  }
  assert.deepEqual(offenders, []);
});

test("transformation count today: no next/image usage, all art is local SVG", () => {
  const users = tsx(path.join(WEB, "src")).filter((f) => /from "next\/image"/.test(fs.readFileSync(f, "utf8")));
  // If this changes, re-check the optimizer settings above and update the PR's image report.
  assert.deepEqual(users.map((f) => path.relative(WEB, f)), []);
  const art = fs.readdirSync(path.join(WEB, "public/art"));
  assert.ok(art.length > 0 && art.every((n) => n.endsWith(".svg")), "public/art is already-optimised SVG");
});
