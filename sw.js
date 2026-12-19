/* Sentinels of the Field - Service Worker
 * Offline-first strategy: pre-cache on install, cache-first on fetch.
 */
const CACHE_NAME = 'sentinels-v1';

/* Core assets that must be present. If any of these fails to cache, the
 * install step fails so we never ship a broken offline shell. */
const CORE_ASSETS = [
  './index.html',
  './manifest.json',
  './lib/tf.min.js',
  './lib/teachablemachine-image.min.js'
];

/* Model assets may not be exported yet. They are cached best-effort: a
 * missing file logs clearly and is skipped instead of breaking install. */
const MODEL_ASSETS = [
  './model/model.json',
  './model/metadata.json',
  './model/weights.bin'
];

/* Pre-cache an asset, returning true on success and false if it is not
 * available yet. Missing files are logged clearly, never thrown. */
async function preCacheAsset(cache, url, required) {
  try {
    const response = await fetch(url, { cache: 'no-store' });
    if (!response || !response.ok) {
      const status = response ? response.status : 'no response';
      if (required) {
        throw new Error(`Required asset unavailable: ${url} (status ${status})`);
      }
      console.warn(`[SW] Skipping optional asset (not exported yet): ${url} (status ${status})`);
      return false;
    }
    await cache.put(url, response);
    console.log(`[SW] Pre-cached: ${url}`);
    return true;
  } catch (err) {
    if (required) {
      throw err;
    }
    console.warn(`[SW] Skipping optional asset (fetch failed): ${url}`, err);
    return false;
  }
}

/* Install: cache the core shell (required) then the model (best-effort). */
self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);

    // Required shell assets - a failure here aborts the install on purpose.
    await Promise.all(CORE_ASSETS.map((url) => preCacheAsset(cache, url, true)));

    // Optional model assets - cache individually so one missing file does
    // not block the others or the service worker activation.
    await Promise.all(MODEL_ASSETS.map((url) => preCacheAsset(cache, url, false)));

    await self.skipWaiting();
  })());
});

/* Activate: drop stale caches, take control of open clients immediately. */
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(
      keys
        .filter((key) => key !== CACHE_NAME)
        .map((key) => caches.delete(key))
    );
    await self.clients.claim();
  })());
});

/* Fetch: cache-first, fall back to network, then to the cached shell. */
self.addEventListener('fetch', (event) => {
  const request = event.request;

  // Only handle same-origin GET requests.
  if (request.method !== 'GET') {
    return;
  }

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) {
    return;
  }

  event.respondWith((async () => {
    // 1. Serve from cache when available.
    const cached = await caches.match(request, { ignoreSearch: true });
    if (cached) {
      return cached;
    }

    // 2. Otherwise go to the network and cache a fresh copy.
    try {
      const response = await fetch(request);
      if (response && response.ok) {
        const cache = await caches.open(CACHE_NAME);
        cache.put(request, response.clone());
      }
      return response;
    } catch (err) {
      // 3. Offline and uncached - fall back to the cached app shell.
      const fallback = await caches.match('./index.html', { ignoreSearch: true });
      if (fallback) {
        return fallback;
      }
      throw err;
    }
  })());
});
