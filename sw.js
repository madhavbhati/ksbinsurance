const CACHE_NAME = 'ksb-policy-app-v12';
const SHARED_CACHE = 'ksb-shared-pdf-v1';
const SHELL_ASSETS = [
  './',
  './index.html',
  './styles.css?v=12',
  './app.js?v=12',
  './assets/ksb-header-data.js?v=12',
  './assets/icon-180.png',
  './assets/icon-192.png',
  './assets/icon-512.png',
  './vendor/pdf-lib.min.js',
  './vendor/pdf.min.js',
  './vendor/pdf.worker.min.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k !== CACHE_NAME && k !== SHARED_CACHE)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);

  // Receive PDF shared from WhatsApp / Files / Gmail via Android Share Sheet (Web Share Target API)
  if (req.method === 'POST' && url.pathname.endsWith('/share-target')) {
    event.respondWith((async () => {
      try {
        const formData = await req.formData();
        const file = formData.get('pdf');
        if (file && typeof file !== 'string') {
          const cache = await caches.open(SHARED_CACHE);
          const sharedKey = new URL('./__shared_pdf__', self.registration.scope).href;
          const headers = new Headers({
            'Content-Type': file.type || 'application/pdf',
            'X-File-Name': encodeURIComponent(file.name || 'Shared_Policy.pdf'),
          });
          await cache.put(sharedKey, new Response(await file.arrayBuffer(), { headers }));
        }
      } catch (_) {}
      const redirectUrl = new URL('./?shared=1', self.registration.scope).href;
      return Response.redirect(redirectUrl, 303);
    })());
    return;
  }

  if (req.method !== 'GET') return;
  if (url.origin !== self.location.origin) return;
  if (url.pathname.includes('/api/')) return;

  // Network-first for HTML/JS/CSS/JSON (manifest must ALWAYS stay fresh for WebAPK share_target!)
  if (req.mode === 'navigate' || url.pathname.endsWith('.html') || url.pathname.endsWith('.js') || url.pathname.endsWith('.css') || url.pathname.endsWith('.json')) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const clone = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, clone));
          }
          return res;
        })
        .catch(() => caches.match(req).then((r) => r || caches.match('./index.html')))
    );
    return;
  }

  // Cache-first for static icons & vendor libraries
  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) return cached;
      return fetch(req).then((res) => {
        if (res && res.ok) {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(req, clone));
        }
        return res;
      });
    })
  );
});
