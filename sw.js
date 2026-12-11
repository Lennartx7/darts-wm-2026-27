const CACHE = "darts-wm-app-v7";
const CORE = ["./", "./index.html", "./manifest.webmanifest", "./icons/icon.svg", "./live-results.json"];

self.addEventListener("install", event => {
  event.waitUntil(Promise.all([
    caches.open(CACHE).then(cache => cache.addAll(CORE)),
    self.skipWaiting()
  ]));
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(key => key.startsWith("darts-wm-app-") && key !== CACHE).map(key => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;

  if (url.pathname.endsWith("/app-version.json")) {
    event.respondWith((async () => {
      try {
        return await fetch(request, { cache: "no-store" });
      } catch (error) {
        return (await (await caches.open(CACHE)).match("./app-version.json")) ||
          new Response("App-Version offline nicht verfügbar.", {
            status: 503,
            headers: { "Content-Type": "application/json; charset=utf-8" }
          });
      }
    })());
    return;
  }

  if (url.pathname.endsWith("/live-results.json")) {
    event.respondWith((async () => {
      const fromCache = async () => {
        const cached = await (await caches.open(CACHE)).match("./live-results.json");
        if (!cached) return null;
        const headers = new Headers(cached.headers);
        headers.set("X-Darts-Data-Source", "cache");
        return new Response(cached.body, {
          status: cached.status,
          statusText: cached.statusText,
          headers
        });
      };

      try {
        const response = await fetch(request, { cache: "no-store" });
        if (response.ok) {
          const cache = await caches.open(CACHE);
          await cache.put("./live-results.json", response.clone());
          const headers = new Headers(response.headers);
          headers.set("X-Darts-Data-Source", "network");
          return new Response(response.body, {
            status: response.status,
            statusText: response.statusText,
            headers
          });
        }
        if (!response.ok) {
          const cached = await fromCache();
          if (cached) return cached;
        }
        return response;
      } catch (error) {
        const cached = await fromCache();
        if (cached) return cached;
        return new Response("Ergebnisdaten offline nicht verfügbar.", {
          status: 503,
          headers: { "Content-Type": "text/plain; charset=utf-8" }
        });
      }
    })());
    return;
  }

  if (request.mode === "navigate") {
    event.respondWith((async () => {
      try {
        const response = await fetch(new Request(request, { cache: "no-cache" }));
        if (response.ok) {
          const cache = await caches.open(CACHE);
          await cache.put("./index.html", response.clone());
        }
        return response;
      } catch (error) {
        return (await (await caches.open(CACHE)).match("./index.html")) || Response.error();
      }
    })());
    return;
  }

  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const cached = await cache.match(request);
    if (cached) return cached;
    const response = await fetch(request);
    if (response.ok) {
      await cache.put(request, response.clone());
    }
    return response;
  })());
});