/**
 * Evaluates src/middleware.ts's config.matcher the way Next does, for unit tests:
 * - reads the literal config object from the source (Next requires it to be a static literal)
 * - compiles each source (path-to-regexp subset used here: "/x", "/x/:path*", "/x/:slug/y",
 *   and raw regex groups "/((?!...).*)") and each `has: [{ type: "host" }]` condition
 * When a build is present, .next/server/middleware-manifest.json (Next's own compiled regexps)
 * is used instead, so the test also checks what the build really emits.
 */
import fs from "node:fs";
import path from "node:path";

type Has = { type: string; value?: string };
type Entry = string | { source: string; has?: Has[]; missing?: Has[] };

export function readMatcherConfig(web: string): Entry[] {
  const s = fs.readFileSync(path.join(web, "src/middleware.ts"), "utf8");
  const m = /export const config = (\{[\s\S]*?\n\});/.exec(s);
  if (!m) throw new Error("config literal not found");
  return (new Function(`return (${m[1]});`)() as { matcher: Entry[] }).matcher;
}

function sourceToRegExp(source: string): RegExp {
  if (source.includes("(")) return new RegExp(`^${source}$`);
  const body = source
    .replace(/\./g, "\\.")
    .replace(/\/:[A-Za-z]+\*/g, "(?:/[^/#?]+)*")
    .replace(/:[A-Za-z]+/g, "[^/#?]+");
  return new RegExp(`^${body}/?$`);
}

export interface Matcher {
  (pathname: string, host?: string): boolean;
  fromBuild: boolean;
}

function hostMatches(has: Has[] | undefined, host: string): boolean {
  for (const h of has ?? []) {
    if (h.type === "query") return false; // these paths are asked without a query string
    if (h.type !== "host") throw new Error(`unsupported has type ${h.type}`);
    const hostname = host.split(":")[0].toLowerCase();
    if (h.value !== undefined && !new RegExp(`^${h.value}$`).test(hostname)) return false;
  }
  return true;
}

export function middlewareMatcher(web: string): Matcher {
  const manifestPath = path.join(web, ".next/server/middleware-manifest.json");
  if (fs.existsSync(manifestPath)) {
    const mf = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as {
      middleware: Record<string, { matchers: { regexp: string; has?: Has[] }[] }>;
    };
    const ms = Object.values(mf.middleware).flatMap((x) => x.matchers);
    // A stale build (from before the current config) would test the wrong thing.
    const cfg = readMatcherConfig(web);
    const fresh = fs.statSync(manifestPath).mtimeMs >= fs.statSync(path.join(web, "src/middleware.ts")).mtimeMs;
    if (fresh && ms.length === cfg.length) {
      const compiled = ms.map((x) => ({ re: new RegExp(x.regexp), has: x.has }));
      const fn = ((p: string, host = "nightlifez.com") => compiled.some((c) => c.re.test(p) && hostMatches(c.has, host))) as Matcher;
      fn.fromBuild = true;
      return fn;
    }
  }
  const compiled = readMatcherConfig(web).map((e) =>
    typeof e === "string" ? { re: sourceToRegExp(e), has: undefined } : { re: sourceToRegExp(e.source), has: e.has }
  );
  const fn = ((p: string, host = "nightlifez.com") => compiled.some((c) => c.re.test(p) && hostMatches(c.has, host))) as Matcher;
  fn.fromBuild = false;
  return fn;
}
