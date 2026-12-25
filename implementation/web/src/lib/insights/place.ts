/** City, country and network of the request, from Cloudflare. Empty on a development machine. */
export function cloudflarePlace(): { city: string; country: string; asn: number } {
  const cf = (globalThis as unknown as Record<symbol, { cf?: { city?: string; country?: string; asn?: number } } | undefined>)[Symbol.for("__cloudflare-context__")]?.cf;
  return { city: String(cf?.city ?? ""), country: String(cf?.country ?? ""), asn: Number(cf?.asn ?? 0) };
}
