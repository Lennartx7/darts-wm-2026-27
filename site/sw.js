// Copyright (c) 2026 Lennartx7. Alle Rechte vorbehalten. Siehe LICENSE.
// The deploy workflow replaces BUILD with a hash of the app files, so every code change installs fresh files.
const BUILD = "dev";
const PREFIX = "darts-wm-app-";
const CACHE = PREFIX + BUILD;
const CORE = [
  "./",
  "./index.html",
  "./css/app.css",
  "./js/app.js",
  "./js/tournament.js",
  "./js/ics.js",
  "./js/sheet.js",
  "./data/schedule.json",
  "./data/results.json",
  "./fonts/barlow-condensed-600.woff2",
  "./fonts/barlow-condensed-700.woff2",
  "./icons/board-2027.svg",
  "./icons/board-2027-180.png",
  "./icons/board-2027-192.png",
  "./icons/board-2027-512.png",
  "./manifest.webmanifest",
];

self.addEventListener("install", event => {
  event.waitUntil(
    caches.open(CACHE)
      .then(cache => cache.addAll(CORE.map(url => new Request(url, { cache: "reload" }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(key => key.startsWith(PREFIX) && key !== CACHE).map(key => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

async function networkFirst(request, cacheKey) {
  const cache = await caches.open(CACHE);
  try {
    const response = await fetch(request, { cache: "no-store" });
    if (response.ok) {
      await cache.put(cacheKey, response.clone());
      return response;
    }
    return (await cache.match(cacheKey)) || response;
  } catch (error) {
    const cached = await cache.match(cacheKey);
    if (!cached) throw error;
    const headers = new Headers(cached.headers);
    headers.set("X-Darts-Data-Source", "cache");
    return new Response(cached.body, { status: cached.status, statusText: cached.statusText, headers });
  }
}

self.addEventListener("fetch", event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;

  if (url.pathname.endsWith("/data/results.json")) {
    event.respondWith(networkFirst(request, "./data/results.json").catch(() =>
      new Response("Ergebnisse offline nicht verfügbar.", { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" } })
    ));
    return;
  }

  if (request.mode === "navigate") {
    event.respondWith(networkFirst(request, "./index.html").catch(() => Response.error()));
    return;
  }

  // The page comes from the network, so its CSS and JS must too; a cached copy would pair new HTML with old styles.
  if (/\.(css|js)$/.test(url.pathname)) {
    event.respondWith(networkFirst(request, url.pathname));
    return;
  }

  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const cached = await cache.match(request, { ignoreSearch: true });
    if (cached) return cached;
    const response = await fetch(request);
    if (response.ok) await cache.put(request, response.clone());
    return response;
  })());
});
