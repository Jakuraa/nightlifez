/**
 * Production Worker entry (wrangler.production.jsonc). Same handler as the preview entry:
 * the generated OpenNext fetch handler plus scheduled() for the 5-minute recovery sweep.
 */
export { default, DOQueueHandler, DOShardedTagCache, BucketCachePurge } from "./preview-worker.ts";
