/**
 * Perf counters for tests/perf-anon-journey.mjs. OFF unless NLZ_PERF_COUNTERS=1, and refused
 * on a production runtime, so a deployed function never carries it.
 *
 * When on (local `next start` only), it counts, per server request:
 *   - page / RSC requests, split by how Next answered them (`x-nextjs-cache` HIT / STALE /
 *     MISS / none). "none" on a page or RSC request is a dynamic render: on Vercel that is a
 *     function invocation. HIT is what the CDN serves without a function.
 *   - API requests, split by whether the response is CDN-cacheable (`public, s-maxage`).
 *   - PostgreSQL queries (pg Client#query).
 * GET /__nlz_perf returns the counters; GET /__nlz_perf?reset=1 zeroes them. The path is
 * answered here, before Next, so no app route exists for it.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    if (process.env.NLZ_PERF_COUNTERS !== "1") return;
    if (process.env.VERCEL_ENV === "production" || process.env.VERCEL === "1") return;
    const { installPerfCounters } = await import("./lib/perfCounters.node.ts");
    await installPerfCounters();
  }
}
