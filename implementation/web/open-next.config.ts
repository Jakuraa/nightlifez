import { defineCloudflareConfig } from "@opennextjs/cloudflare";

// No persistent incremental cache yet: ISR pages and unstable_cache render fresh on every
// request on Workers (correct, but more database reads than on Vercel). Before moving
// production traffic, add an R2 incremental cache plus a tag cache so revalidateTag in
// publicCatalog.ts keeps working; see the PR's Cloudflare notes.
export default defineCloudflareConfig();
