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
    // Cron runs anywhere in the world; the service binding brings the work to the Worker's own place, next to the database.
    const self = env.WORKER_SELF_REFERENCE as { fetch(r: Request): Promise<Response> } | undefined;
    await runScheduledCron(self ? (request) => self.fetch(request) : fetchHandler, env, ctx, { cron: controller.cron, scheduledTime: controller.scheduledTime });
  }
};

// The generated worker exports these; keep them exported so any binding to them still resolves.
// @ts-ignore `.open-next/worker.js` is generated at build time
export { DOQueueHandler, DOShardedTagCache, BucketCachePurge } from "../.open-next/worker.js";
