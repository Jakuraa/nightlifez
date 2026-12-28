const CACHE_NAME = "nightlifez-shell-v2";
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
  "/report",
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

// A knock from our server. The text is not inside: the phone asks for it, so Google and Apple never see it.
self.addEventListener("push", (event) => {
  event.waitUntil(
    fetch("/api/market/push?news=1", { credentials: "same-origin", cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null)
      .then((j) => {
        const n = (j && j.news) || { title: "NIGHTLIFEZ", body: "There is something new for you.", url: "/", tag: "news" };
        return self.registration.showNotification(n.title, { body: n.body, tag: n.tag, renotify: true, icon: "/icons/icon-192x192.png", badge: "/icons/icon-192x192.png", data: { url: n.url } });
      })
  );
});
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL((event.notification.data && event.notification.data.url) || "/", self.location.origin);
  if (url.origin !== self.location.origin) return;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((all) => {
      const open = all.find((c) => new URL(c.url).pathname === url.pathname);
      if (open) return open.focus().then((c) => (c && "navigate" in c ? c.navigate(url.href) : undefined)).catch(() => undefined);
      return self.clients.openWindow(url.href);
    })
  );
});
