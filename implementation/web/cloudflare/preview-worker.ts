/**
 * Custom Worker entry for the isolated Cloudflare preview (wrangler.preview.jsonc).
 * OpenNext's documented custom-Worker pattern: reuse the generated fetch handler, add a
 * scheduled() handler, re-export the generated Durable Object classes. The generated
 * .open-next/worker.js is never edited; it is rebuilt by `opennextjs-cloudflare build`.
 * https://opennext.js.org/cloudflare/howtos/custom-worker
 */
// @ts-ignore `.open-next/worker.js` is generated at build time
import { default as handler } from "../.open-next/worker.js";
import { runScheduledCron, type WorkerFetch } from "./scheduledCron.ts";

interface ScheduledControllerLike {
  cron: string;
  scheduledTime: number;
}
interface ExecutionContextLike {
  waitUntil(promise: Promise<unknown>): void;
}

const fetchHandler = (handler as { fetch: WorkerFetch }).fetch;

export default {
  fetch: fetchHandler,
  async scheduled(controller: ScheduledControllerLike, env: Record<string, unknown>, ctx: ExecutionContextLike) {
    // Every five minutes only one small note is read: is a planned phone message due? The database sleeps on.
    if (controller.cron === "*/5 * * * *" && env.NIGHTLIFEZ_ENV === "production") {
      const due = Number((await (env.BOT as { get(k: string): Promise<string | null> } | undefined)?.get("castnext")) ?? 0), secret = typeof env.CRON_SECRET === "string" ? env.CRON_SECRET.trim() : "";
      if (!(due > 0 && due <= Date.now()) || secret.length < 16) return;
      const me = env.WORKER_SELF_REFERENCE as { fetch(r: Request): Promise<Response> } | undefined, ask = new Request("https://scheduled.nightlifez.internal/api/cron/casts", { headers: { authorization: `Bearer ${secret}` } }), r = await (me ? me.fetch(ask) : fetchHandler(ask, env, ctx));
      if (!r.ok) throw new Error(`Planned messages failed: HTTP ${r.status}`); return;
    }
    // Cron runs anywhere in the world; the service binding brings the work to the Worker's own place, next to the database.
    const self = env.WORKER_SELF_REFERENCE as { fetch(r: Request): Promise<Response> } | undefined;
    await runScheduledCron(self ? (request) => self.fetch(request) : fetchHandler, env, ctx, { cron: controller.cron, scheduledTime: controller.scheduledTime });
  }
};

// The generated worker exports these; keep them exported so any binding to them still resolves.
// @ts-ignore `.open-next/worker.js` is generated at build time
export { DOQueueHandler, DOShardedTagCache, BucketCachePurge } from "../.open-next/worker.js";
