#!/usr/bin/env node
// Build step for Cloudflare Workers Builds (Worker nightlifez-portal). Run from the repository root:
//   node implementation/web/scripts/cf-prod/ci-build.mjs
//
// Next.js prerenders a few public pages and needs a database for that. This uses an EMPTY throwaway
// PostgreSQL on the build machine, never production: no production secret is needed at build time.
// The prerendered pages are not uploaded to the page cache, so the live Worker renders them from the
// real database on the first visit. The schema change is applied by the new version's first request.
//
// The deploy step only uploads a version (`wrangler versions upload --keep-vars`); sending visitors
// to it is a separate step after the checks.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const WEB = fileURLToPath(new URL("../../", import.meta.url));
const ROOT = fileURLToPath(new URL("../../../../", import.meta.url));

// Production runs without Hyperdrive; drop the placeholder line in this checkout only.
const config = join(WEB, "wrangler.production.jsonc");
writeFileSync(config, readFileSync(config, "utf8").split("\n").filter((l) => !l.includes("HYPERDRIVE_ID_PLACEHOLDER")).join("\n"));

execFileSync("npm", ["i", "--no-save", "--no-audit", "--no-fund", "embedded-postgres@16.15.0-beta.19"], { cwd: ROOT, stdio: "inherit" });
const entry = createRequire(join(ROOT, "package.json")).resolve("embedded-postgres");
const { default: EmbeddedPostgres } = await import(pathToFileURL(entry).href);
const pg = new EmbeddedPostgres({
  databaseDir: join(tmpdir(), `nlz-build-pg-${process.pid}`),
  user: "build",
  password: "build",
  port: 5544,
  persistent: false,
  createPostgresUser: process.getuid?.() === 0,
  onLog() {},
  onError() {}
});

let code = 0;
await pg.initialise();
await pg.start();
try {
  await pg.createDatabase("nlz_build");
  execFileSync("npx", ["opennextjs-cloudflare", "build", "-c", "wrangler.production.jsonc"], {
    cwd: WEB,
    stdio: "inherit",
    env: {
      ...process.env,
      NODE_ENV: "production",
      NIGHTLIFEZ_ENV: "production",
      // next.config.ts bakes this into the browser code; without it the old home page and booking come back.
      NIGHTLIFEZ_MARKETPLACE_MODE: "true",
      DATABASE_URL: "postgres://build:build@127.0.0.1:5544/nlz_build",
      NIGHTLIFEZ_AUTH_SECRET: "build-only-placeholder-with-32-bytes-min",
      NIGHTLIFEZ_SESSION_SECRET: "build-only-placeholder-session-32-bytes"
    }
  });
} catch (e) {
  console.error(e.message);
  code = 1;
} finally {
  await pg.stop();
}
process.exit(code);
