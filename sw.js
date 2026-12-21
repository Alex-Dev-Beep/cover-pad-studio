/* Caché local de los archivos de la aplicación. Incrementar la versión al publicar cambios. */
const CACHE = "coverpad-studio-v2-" + self.registration.scope;
const ASSETS = ["./", "./index.html", "./styles.css", "./app.js", "./mark.svg", "./cover_pad.py"];
self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(ASSETS)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys
    .filter((key) => key.startsWith("coverpad-studio-") && key.endsWith(self.registration.scope) && key !== CACHE)
    .map((key) => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET" || !event.request.url.startsWith(self.registration.scope)) return;
  event.respondWith(caches.open(CACHE).then(async (cache) => {
    const hit = await cache.match(event.request);
    return hit || fetch(event.request);
  }));
});
