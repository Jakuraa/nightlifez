import { defineCloudflareConfig } from "@opennextjs/cloudflare";
import kvIncrementalCache from "@opennextjs/cloudflare/overrides/incremental-cache/kv-incremental-cache";
import memoryQueue from "@opennextjs/cloudflare/overrides/queue/memory-queue";

// Public pages are kept in KV (binding NEXT_INC_CACHE_KV) and refreshed in the background after their
// revalidate time (60 to 300 seconds), so visitors rarely wait for the database and it can sleep.
// There is no tag cache: an edited event shows after at most that time. Prices and places are always
// checked again when somebody books.
export default defineCloudflareConfig({ incrementalCache: kvIncrementalCache, queue: memoryQueue, enableCacheInterception: true });
