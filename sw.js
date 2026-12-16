const CACHE_NAME = "band-oefenplayer-shell-v13";
const SHELL_ASSETS = [
  "./",
  "./index.html",
  "./styles.css",
  "./manifest.webmanifest",
  "./js/app.js",
  "./js/audio-engine.js",
  "./js/crypto.js",
  "./js/offline-store.js",
  "./js/pdf-viewer.js",
  "./js/user-state.js",
  "./js/sync-store.js",
  "./vendor/pdf.min.mjs",
  "./vendor/pdf.worker.min.mjs",
  "./vendor/SignalsmithStretch.mjs",
  "./icons/icon.svg",
  "./icons/icon-192.png",
  "./icons/icon-512.png"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        Promise.all(
          SHELL_ASSETS.map((asset) =>
            fetch(new Request(asset, { cache: "reload" })).then((res) => {
              if (!res.ok) throw new Error(`SW precache HTTP ${res.status} voor ${asset}`);
              return cache.put(asset, res);
            })
          )
        )
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

function fetchFresh(req) {
  if (req.mode === "navigate") {
    return fetch(req.url, { cache: "no-cache", credentials: "same-origin" });
  }
  return fetch(req, { cache: "no-cache" });
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Never serve cached /preview/ assets from the root PWA service worker.
  if (url.pathname.includes("/preview/")) return;

  // Encrypted media and PDFs are handled explicitly via IndexedDB in offline-store.js,
  // with fresh network fallback (bypassing HTTP max-age cache) when online.
  if (url.pathname.includes("/data/tracks/") || url.pathname.includes("/data/pdfs/") || url.pathname.includes("/data/covers/")) {
    event.respondWith(
      caches.match(req).then((hit) => hit || fetch(req, { cache: "no-store" }))
    );
    return;
  }

  // Network-first for vault.json & playlist.enc so setlist updates arrive immediately when online
  if (url.pathname.endsWith("/data/vault.json") || url.pathname.endsWith("/data/playlist.enc")) {
    event.respondWith(
      fetchFresh(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
          }
          return res;
        })
        .catch(() => caches.match(req, { ignoreSearch: true }))
    );
    return;
  }

  // Network-first for app shell assets so HTML, CSS, and JS always match when online
  event.respondWith(
    fetchFresh(req)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: true }))
  );
});
