const CACHE_NAME = "todocook-v3";
// Pages gardées pour s'ouvrir sans réseau (la liste de courses en magasin). Effacé à la connexion
// et à la déconnexion (src/lib/offline-shopping.ts), comme la liste enregistrée sur l'appareil.
const PAGES_CACHE = "todocook-pages";
const OFFLINE_PAGES = ["/liste-courses"];
const STATIC_ASSETS = ["/manifest.json", "/icons/icon-192x192.png", "/offline.html"];

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await cache.addAll(STATIC_ASSETS);
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith("todocook-") && key !== CACHE_NAME && key !== PAGES_CACHE)
      .map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

/** Scripts et styles d'une page gardée, pour qu'elle s'ouvre hors connexion dès la première visite. */
async function keepPage(pathname, response) {
  const cache = await caches.open(PAGES_CACHE);
  await cache.put(pathname, response.clone());
  const html = await response.text();
  const assets = [...new Set(html.match(/\/_next\/static\/[^"'\s)<>\\]+/g) || [])];
  const statics = await caches.open(CACHE_NAME);
  await Promise.all(assets.map(async (asset) => {
    if (await statics.match(asset)) return;
    const file = await fetch(asset).catch(() => null);
    if (file && file.ok && !file.redirected) await statics.put(asset, file);
  }));
}

/** Réseau d'abord ; la dernière version reçue sert hors connexion. Jamais une redirection (ex. vers /login). */
async function offlinePage(event, pathname) {
  try {
    const response = await fetch(event.request);
    if (response.ok && !response.redirected && response.type === "basic") {
      event.waitUntil(keepPage(pathname, response.clone()).catch(() => undefined));
    }
    return response;
  } catch {
    const cached = await (await caches.open(PAGES_CACHE)).match(pathname);
    return cached || caches.match("/offline.html");
  }
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  if (request.mode === "navigate") {
    if (OFFLINE_PAGES.includes(url.pathname)) {
      event.respondWith(offlinePage(event, url.pathname));
      return;
    }
    event.respondWith(fetch(request).catch(() => caches.match("/offline.html")));
    return;
  }
  // Le manifeste évolue avec le déploiement. Garder la copie locale en secours.
  if (url.pathname === "/manifest.json") {
    event.respondWith(fetch(request).catch(() => caches.match("/manifest.json")));
    return;
  }
  if (!url.pathname.startsWith("/_next/static/") && !url.pathname.startsWith("/icons/") &&
      !STATIC_ASSETS.includes(url.pathname)) return;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(request);
    if (cached) return cached;
    const response = await fetch(request);
    if (response.ok && !response.redirected) await cache.put(request, response.clone());
    return response;
  })());
});

// La page demande à être gardée (utile dès la première visite, avant que le service worker la contrôle)
self.addEventListener("message", (event) => {
  const path = event.data && event.data.type === "keep-page" ? event.data.path : null;
  if (!OFFLINE_PAGES.includes(path)) return;
  event.waitUntil((async () => {
    const response = await fetch(path, { credentials: "same-origin" }).catch(() => null);
    if (response && response.ok && !response.redirected) await keepPage(path, response).catch(() => undefined);
  })());
});
