/* Sentinels of the Field — Offline-First Service Worker */
const CACHE_NAME = "sentinels-v5";

const CORE_ASSETS = [
  "./",
  "./index.html",
  "./styles.css",
  "./app.js",
  "./manifest.json",
  "./bg-day.svg",
  "./bg-night.svg",
  "./icons/icon-192.png",
  "./icons/icon-512.png"
];

// Optional assets (cached when present; won't break install before lib/ or model/ exist)
const OPTIONAL_ASSETS = [
  "./lib/tf.min.js",
  "./lib/teachablemachine-image.min.js",
  "./model/model.json",
  "./model/metadata.json",
  "./model/weights.bin"
];

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await cache.addAll(CORE_ASSETS);
    for (const url of OPTIONAL_ASSETS) {
      try {
        const res = await fetch(url, { cache: "no-store" });
        if (res.ok) await cache.put(url, res);
      } catch (_) {
        // Optional file not placed yet — will be cached automatically on first fetch
      }
    }
    self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)));
    self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  const reqUrl = new URL(event.request.url);
  if (reqUrl.origin !== self.location.origin) return;

  const isCoreApp =
    reqUrl.pathname.endsWith("/") ||
    reqUrl.pathname.endsWith("/index.html") ||
    reqUrl.pathname.endsWith("/app.js") ||
    reqUrl.pathname.endsWith("/styles.css") ||
    reqUrl.pathname.includes("/model/");

  event.respondWith((async () => {
    if (isCoreApp) {
      try {
        const fresh = await fetch(event.request);
        if (fresh && fresh.ok) {
          const cache = await caches.open(CACHE_NAME);
          cache.put(event.request, fresh.clone());
        }
        return fresh;
      } catch (_) {
        const cached = await caches.match(event.request);
        return cached || caches.match("./index.html");
      }
    }

    const cached = await caches.match(event.request);
    if (cached) return cached;
    try {
      const fresh = await fetch(event.request);
      if (fresh && fresh.ok) {
        const cache = await caches.open(CACHE_NAME);
        cache.put(event.request, fresh.clone());
      }
      return fresh;
    } catch (_) {
      return caches.match("./index.html");
    }
  })());
});
