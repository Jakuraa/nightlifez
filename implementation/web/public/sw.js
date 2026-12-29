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

// The browser changed the address of this phone: tell the server, so notifications go on.
self.addEventListener("pushsubscriptionchange", (event) => {
  const old = event.oldSubscription || null;
  event.waitUntil(
    Promise.resolve(event.newSubscription || (old && self.registration.pushManager.subscribe(old.options)))
      .then((s) => s && fetch("/api/market/push", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind: "USER", endpoint: s.endpoint }) }))
      .catch(() => undefined)
  );
});
// A knock from our server. The text is not inside: the phone asks for it, so Google and Apple never see it.
self.addEventListener("push", (event) => {
  event.waitUntil(
    self.registration.pushManager.getSubscription().catch(() => null).then((me) => fetch("/api/market/push?news=1", { credentials: "same-origin", cache: "no-store", headers: me ? { "x-nlz-phone": me.endpoint } : {} }))
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null)
      .then((j) => {
        const n = (j && j.news) || { title: "NIGHTLIFEZ", body: "There is something new for you.", url: "/", tag: "news" };
        // a page that is open plays its own sound and asks for the news at once
        self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((all) => all.forEach((c) => c.postMessage({ nlz: "bell" }))).catch(() => undefined);
        return self.registration.showNotification(n.title, { body: n.body, tag: n.tag, renotify: true, requireInteraction: Boolean(n.hold), ...(n.vibrate === false ? {} : { vibrate: n.hold ? [400, 200, 400, 200, 800] : [200, 100, 200] }), ...(n.answer ? { actions: [{ action: "yes", title: "Confirm" }, { action: "open", title: "Open" }] } : {}), icon: "/icons/icon-192x192.png", badge: "/icons/icon-192x192.png", data: { url: n.url, answer: n.answer || null } });
      })
  );
});
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL((event.notification.data && event.notification.data.url) || "/", self.location.origin);
  if (url.origin !== self.location.origin) return;
  const answer = event.notification.data && event.notification.data.answer;
  if (event.action === "yes" && answer) {
    event.waitUntil(
      fetch("/api/market/organiser?org=" + encodeURIComponent(answer.org), { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "reserve", id: answer.id, yes: true }) })
        .then((r) => r.json().then((j) => (r.ok ? "Confirmed. The guest is on your door list." : j.error || "Please open the app."))).catch(() => "No internet. Please open the app.")
        .then((body) => self.registration.showNotification("Reservation", { body, tag: "rv-done", icon: "/icons/icon-192x192.png", badge: "/icons/icon-192x192.png", data: { url: url.pathname + url.hash } }))
        .then(() => self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((all) => all.forEach((c) => c.postMessage({ nlz: "bell" }))))
    );
    return;
  }
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((all) => {
      const open = all.find((c) => new URL(c.url).pathname === url.pathname);
      if (open) return open.focus().then((c) => (c && "navigate" in c ? c.navigate(url.href) : undefined)).catch(() => undefined);
      return self.clients.openWindow(url.href);
    })
  );
});
