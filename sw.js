const APP_VERSION = '2.9.1';
const CACHE_NAME = `zaylo-v${APP_VERSION}`;
// App files are served stale-while-revalidate from the release-scoped cache.
const REQUIRED_ASSETS = [
    './',
    './index.html',
    './index.js',
    './groups.html',
    './groups.js',
    './styles.css',
    './zaylo-ui.css',
    './app.js',
    './manifest.json',
    './auth.html',
    './auth.js',
    './setup.html',
    './setup.js',
    './runtime-config.js',
    './mqtt.js',
    './device.js',
    './device.html',
    './device-service.js',
    './blind-device.html',
    './blind-device.js',
    './diagnostics.html',
    './diagnostics.js',
    './diagnostics.css',
    './paho-mqtt.min.js',
    './state-store.js',
    './automation-engine.js',
    './blind-schema.js',
    './blind-sync.js',
    './blind-renderer.js',
    './qrcode-gen.js',
    './home-service.js'
];
const OPTIONAL_ASSETS = [
    './icon-192.png',
    './icon-512.png',
    './icon-192-maskable.png',
    './icon-512-maskable.png',
    './icon-splash.png'
];

// Install event - cache assets
// Uses cache:'reload' to bypass HTTP cache and ensure fresh copies are fetched,
// avoiding mismatch with query-string versioned URLs in HTML pages.
self.addEventListener('install', (event) => {
    event.waitUntil((async () => {
        const cache = await caches.open(CACHE_NAME);
        console.log(`[SW] Caching required app shell v${APP_VERSION}`);

        // A required failure rejects installation, preserving the previously
        // active complete cache instead of activating a partial release.
        await cache.addAll(REQUIRED_ASSETS.map(url =>
            new Request(url, { cache: 'reload' })
        ));

        const optionalResults = await Promise.allSettled(OPTIONAL_ASSETS.map(url =>
            cache.add(new Request(url, { cache: 'reload' }))
        ));
        const failed = optionalResults.filter(result => result.status === 'rejected');
        if (failed.length) console.warn(`[SW] ${failed.length} optional asset(s) were not cached`);
        await self.skipWaiting();
    })());
});

async function fetchWithTimeout(request, options = {}, timeoutMs = 5000) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
        return await fetch(request, { ...options, signal: controller.signal });
    } finally {
        clearTimeout(timeout);
    }
}

// Activate event - clean up old caches and claim clients immediately
self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys().then((cacheNames) => {
            return Promise.all(
                cacheNames.map((cacheName) => {
                    if (cacheName.startsWith('zaylo-v') && cacheName !== CACHE_NAME) {
                        console.log('[SW] Deleting old cache:', cacheName);
                        return caches.delete(cacheName);
                    }
                })
            );
        }).then(() => self.clients.claim())
    );
});

// Fetch event - Stale-While-Revalidate for app shell, Network-First for API
self.addEventListener('fetch', (event) => {
    const url = new URL(event.request.url);
    const isOrigin = url.origin === self.location.origin;
    const isFirebaseCDN = url.hostname === 'www.gstatic.com';
    const isFirebaseAPI = url.hostname.includes('firestore.googleapis.com') ||
        url.hostname.includes('identitytoolkit.googleapis.com') ||
        url.hostname.includes('securetoken.googleapis.com');
    const isFontCDN = url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com';

    // DEFENSE IN DEPTH: Three layers of protection prevent accidental caching
    // 1. Skip ALL non-GET requests first (POST, PUT, WebSocket upgrades)
    if (event.request.method !== 'GET') {
        return;
    }

    // 2. Never cache Firebase API calls (auth, firestore) - always go to network
    if (isFirebaseAPI) {
        return;
    }

    // 3. Skip cross-origin requests except known CDNs
    if (!isOrigin && !isFirebaseCDN && !isFontCDN) {
        return;
    }

    // (navigations and app files share one strategy below)

    // Same-origin app files: Stale-While-Revalidate.
    // The cache is scoped to this release (CACHE_NAME = zaylo-v<version>) and
    // precached at install, so pages and scripts open instantly from the phone
    // instead of waiting on ~15 network round-trips per screen. Every request
    // still revalidates in the background, so even a release shipped without a
    // version bump heals on the next launch. Offline uses the cached copy.
    if (isOrigin) {
        const cacheKey = url.origin + url.pathname;
        const refresh = fetchWithTimeout(event.request, { cache: 'no-cache' }, 8000)
            .then(async (networkResponse) => {
                if (networkResponse && networkResponse.status === 200 && networkResponse.type === 'basic') {
                    const cache = await caches.open(CACHE_NAME);
                    await cache.put(cacheKey, networkResponse.clone());
                }
                return networkResponse;
            });
        event.waitUntil(refresh.then(() => undefined, () => undefined));
        event.respondWith((async () => {
            const cached = await caches.match(cacheKey) ||
                await caches.match(event.request, { ignoreSearch: true });
            if (cached) return cached;
            try {
                return await refresh;
            } catch (error) {
                if (event.request.mode === 'navigate') {
                    const shell = await caches.match(new URL('./index.html', self.location).href);
                    if (shell) return shell;
                }
                return Response.error();
            }
        })());
        return;
    }

    // CDN assets: Cache-First (fonts, Firebase SDK)
    event.respondWith(
        caches.match(event.request)
            .then((response) => {
                if (response) return response;

                return fetch(event.request).then(async (networkResponse) => {
                    if (networkResponse && (networkResponse.status === 200 || networkResponse.type === 'opaque')) {
                        const responseToCache = networkResponse.clone();
                        const cache = await caches.open(CACHE_NAME);
                        await cache.put(event.request, responseToCache);
                    }
                    return networkResponse;
                });
            })
            .catch(() => null)
    );
});

// Pages ask which release this worker serves, to decide whether to offer a refresh.
self.addEventListener('message', (event) => {
    if (event.data && event.data.type === 'zaylo-version?' && event.source) {
        event.source.postMessage({ type: 'zaylo-version', version: APP_VERSION });
    }
});
