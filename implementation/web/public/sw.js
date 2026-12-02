const CACHE_NAME = "nightlifez-shell-v1";
const STATIC_ASSETS = [
  "/offline",
  "/manifest.webmanifest",
  "/brand/nightlifez-globe.png",
  "/brand/nightlifez-header.png",
  "/icons/icon-192x192.png",
  "/icons/icon-512x512.png"
];

const PRIVATE_PREFIXES = [
  "/api/",
  "/bookings",
  "/account",
  "/organiser",
  "/promoter",
  "/venue-portal",
  "/staff",
  "/admin",
  "/exclusive-access"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(STATIC_ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Never cache private account, payment, booking, partner, or API responses
  if (PRIVATE_PREFIXES.some((p) => url.pathname === p || url.pathname.startsWith(p))) {
    return;
  }

  // Static brand & icon assets: cache-first
  if (
    url.pathname.startsWith("/brand/") ||
    url.pathname.startsWith("/icons/") ||
    url.pathname.startsWith("/art/") ||
    url.pathname === "/favicon.ico" ||
    url.pathname === "/manifest.webmanifest"
  ) {
    event.respondWith(
      caches.match(req).then((cached) => {
        if (cached) return cached;
        return fetch(req).then((res) => {
          if (res.ok) {
            const clone = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, clone)).catch(() => {});
          }
          return res;
        });
      })
    );
    return;
  }

  // Navigations: network-first with offline fallback
  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req).catch(() => caches.match("/offline").then((r) => r || Response.error()))
    );
  }
});
