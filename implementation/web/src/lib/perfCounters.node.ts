/**
 * Local-only perf counters (see src/instrumentation.ts). Never imported unless
 * NLZ_PERF_COUNTERS=1 on a non-Vercel runtime.
 */
import http from "node:http";
import { createRequire } from "node:module";

export interface PerfCounters {
  pageRequests: number;
  /** Page/RSC answered without x-nextjs-cache: rendered for this request (a function invocation on Vercel). */
  dynamicRenders: number;
  /** x-nextjs-cache HIT (CDN hit on Vercel, no function). */
  cacheHits: number;
  /** x-nextjs-cache STALE: served from cache, one background regeneration (amortised ISR). */
  cacheStale: number;
  /** x-nextjs-cache MISS: rendered once and stored (first visit after deploy / revalidateTag). */
  cacheMisses: number;
  apiRequests: number;
  /** API answered with `public, s-maxage`: CDN hit on Vercel after the first call. */
  apiCdnCacheable: number;
  dbQueries: number;
  byPath: Record<string, string[]>;
}

const STATIC_PREFIXES = ["/_next/static", "/_next/image", "/art/", "/brand/", "/icons/", "/favicon", "/sw.js", "/manifest", "/apple-touch", "/og-"];

function fresh(): PerfCounters {
  return {
    pageRequests: 0,
    dynamicRenders: 0,
    cacheHits: 0,
    cacheStale: 0,
    cacheMisses: 0,
    apiRequests: 0,
    apiCdnCacheable: 0,
    dbQueries: 0,
    byPath: {}
  };
}

declare global {
  var __nlzPerf: PerfCounters | undefined;
  var __nlzPerfInstalled: boolean | undefined;
}

export async function installPerfCounters(): Promise<void> {
  if (globalThis.__nlzPerfInstalled) return;
  globalThis.__nlzPerfInstalled = true;
  globalThis.__nlzPerf = fresh();

  const require = createRequire(import.meta.url);
  try {
    const pg = require("pg") as { Client: { prototype: { query: (...a: unknown[]) => unknown } } };
    const original = pg.Client.prototype.query;
    pg.Client.prototype.query = function patchedQuery(this: unknown, ...args: unknown[]) {
      if (globalThis.__nlzPerf) globalThis.__nlzPerf.dbQueries += 1;
      return original.apply(this, args);
    };
  } catch {
    // pg not resolvable: DB counter stays 0 (reported by the journey script).
  }

  const originalEmit = http.Server.prototype.emit;
  http.Server.prototype.emit = function patchedEmit(this: http.Server, event: string, ...args: unknown[]) {
    if (event === "request") {
      const req = args[0] as http.IncomingMessage;
      const res = args[1] as http.ServerResponse;
      const url = new URL(req.url || "/", "http://local");
      if (url.pathname === "/__nlz_perf") {
        const body = JSON.stringify(globalThis.__nlzPerf);
        if (url.searchParams.get("reset") === "1") globalThis.__nlzPerf = fresh();
        res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
        res.end(body);
        return true;
      }
      res.once("finish", () => classify(req, res, url));
    }
    return (originalEmit as (...a: unknown[]) => boolean).apply(this, [event, ...args]);
  } as typeof http.Server.prototype.emit;
}

function classify(req: http.IncomingMessage, res: http.ServerResponse, url: URL) {
  const c = globalThis.__nlzPerf;
  if (!c) return;
  const path = url.pathname;
  if (STATIC_PREFIXES.some((p) => path.startsWith(p)) || /\.(png|svg|jpg|jpeg|webp|ico|txt|xml|js|css|woff2?)$/.test(path)) return;
  const tag = (label: string) => {
    const key = `${req.method} ${path}${url.searchParams.has("_rsc") || req.headers["rsc"] ? " [rsc]" : ""}`;
    (c.byPath[key] ??= []).push(label);
  };
  if (path.startsWith("/api/")) {
    c.apiRequests += 1;
    const cc = String(res.getHeader("cache-control") ?? "");
    const cdn = /\bpublic\b/.test(cc) && /s-maxage=\d+/.test(cc);
    if (cdn) c.apiCdnCacheable += 1;
    tag(cdn ? "api-cdn" : "api");
    return;
  }
  c.pageRequests += 1;
  const cache = String(res.getHeader("x-nextjs-cache") ?? "").toUpperCase();
  if (res.statusCode >= 300 && res.statusCode < 400) {
    tag(`redirect-${res.statusCode}`);
    return;
  }
  if (cache === "HIT") c.cacheHits += 1;
  else if (cache === "STALE") c.cacheStale += 1;
  else if (cache === "MISS") c.cacheMisses += 1;
  else c.dynamicRenders += 1;
  tag(cache || "dynamic");
}
