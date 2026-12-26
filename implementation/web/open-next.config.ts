import { defineCloudflareConfig } from "@opennextjs/cloudflare";
import kvIncrementalCache from "@opennextjs/cloudflare/overrides/incremental-cache/kv-incremental-cache";
import memoryQueue from "@opennextjs/cloudflare/overrides/queue/memory-queue";
import kvNextTagCache from "@opennextjs/cloudflare/overrides/tag-cache/kv-next-tag-cache";

// Public pages are kept in KV (binding NEXT_INC_CACHE_KV) and refreshed in the background after their
// revalidate time (60 to 300 seconds), so visitors rarely wait for the database and it can sleep.
// The tag cache (binding NEXT_TAG_CACHE_KV, same store) makes invalidatePublicCatalog() work here: catalogue reads live a day,
// so without it a new, changed or finished event showed only after the next deploy. Marks reach every place within 60 seconds.
export default defineCloudflareConfig({ incrementalCache: kvIncrementalCache, tagCache: kvNextTagCache, queue: memoryQueue, enableCacheInterception: true });
