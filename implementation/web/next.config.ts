import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  transpilePackages: ["@nightlifez/shared"],
  // Tells the browser code that booking and payment run over WhatsApp (marketplace mode). Not a secret.
  env: { NEXT_PUBLIC_NLZ_MARKET: process.env.NIGHTLIFEZ_MARKETPLACE_MODE === "true" ? "1" : "" },
  outputFileTracingRoot: path.join(__dirname, "../.."),
  // No component uses next/image today (all art is local SVG or data URLs), so the image
  // optimizer runs 0 transformations. If next/image is added: optimised results are kept a year
  // (sources are versioned by URL), only a few widths are generated, WebP only, and static art
  // under /art, /brand, /icons must pass `unoptimized` (tests/images-config.test.ts).
  images: {
    minimumCacheTTL: 31536000,
    deviceSizes: [640, 1080, 1920],
    imageSizes: [64, 128, 256],
    formats: ["image/webp"]
  },
  // Other spellings of a city that people type and link to.
  async redirects() {
    return [{ source: "/crew", destination: "/mates", permanent: false }, ...Object.entries({ bangalore: "bengaluru", blr: "bengaluru", madras: "chennai", cochin: "kochi", ernakulam: "kochi", bombay: "mumbai", calcutta: "kolkata" }).flatMap(([old, now]) => [
      { source: `/c/${old}`, destination: `/c/${now}`, permanent: true },
      { source: `/c/${old}/:path*`, destination: `/c/${now}/:path*`, permanent: true }
    ])];
  },
  poweredByHeader: false,
  async headers() {
    return [
      // No other website may put ours into a frame (fake buttons over the admin page), and browsers must not guess file types.
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=(self), payment=()" },
          { key: "Strict-Transport-Security", value: "max-age=31536000" }
        ]
      },
      // Photos and files under /api set their own, stricter rule.
      { source: "/((?!api/).*)", headers: [{ key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'" }] },
      // Static art: not content-hashed, so a day in the browser (+ a week stale) rather than a year.
      ...["/art/:path*", "/brand/:path*", "/icons/:path*"].map((source) => ({
        source,
        headers: [{ key: "Cache-Control", value: "public, max-age=86400, stale-while-revalidate=604800" }]
      })),
      {
        source: "/bookings",
        headers: [
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "Cache-Control", value: "no-store" }
        ]
      }
    ];
  }
};

export default nextConfig;
