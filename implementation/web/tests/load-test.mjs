import assert from "node:assert/strict";

const BASE_URL = process.env.E2E_BASE_URL ?? "http://127.0.0.1:3000";

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx];
}

async function runWave(concurrency, requestsPerWorker) {
  const latencies = [];
  let errors = 0;

  const endpoints = [
    "/api/health",
    "/api/ready",
    "/api/events",
    "/api/exclusive-access",
    "/events/solstice-soundwave-bengaluru-2026"
  ];

  const t0 = Date.now();
  await Promise.all(
    Array.from({ length: concurrency }, async (_, workerIdx) => {
      for (let i = 0; i < requestsPerWorker; i++) {
        const path = endpoints[(workerIdx + i) % endpoints.length];
        const reqStart = Date.now();
        try {
          const res = await fetch(`${BASE_URL}${path}`);
          await res.arrayBuffer();
          if (res.status >= 500) errors++;
        } catch {
          errors++;
        } finally {
          latencies.push(Date.now() - reqStart);
        }
      }
    })
  );
  const totalMs = Date.now() - t0;
  latencies.sort((a, b) => a - b);
  return {
    concurrency,
    totalRequests: latencies.length,
    errors,
    errorRatePct: Number(((errors / latencies.length) * 100).toFixed(2)),
    p50Ms: percentile(latencies, 50),
    p95Ms: percentile(latencies, 95),
    p99Ms: percentile(latencies, 99),
    rps: Number(((latencies.length / totalMs) * 1000).toFixed(1))
  };
}

async function main() {
  const waves = [
    { label: "1x Baseline", concurrency: 10, reqs: 15 },
    { label: "3x Peak Load", concurrency: 30, reqs: 15 },
    { label: "5x Spike Stress", concurrency: 50, reqs: 15 }
  ];

  const report = [];
  for (const w of waves) {
    const res = await runWave(w.concurrency, w.reqs);
    report.push({ level: w.label, ...res });
    assert.equal(res.errors, 0, `${w.label} had ${res.errors} server/network errors`);
  }
  console.log(JSON.stringify({ loadTestResults: report }, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
