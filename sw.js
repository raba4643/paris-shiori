
// パリ修学旅行しおり専用キャッシュ。更新時は必ずバージョンを上げる。
const CACHE_NAME = 'paris-shiori-v7';
const CACHE_PREFIX = 'paris-shiori-';
const NAVIGATION_TIMEOUT_MS = 3000;
const ASSET_TIMEOUT_MS = 5000;

const PRECACHE_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './icon-192.png',
  './icon-512.png',
  './apple-touch-icon.png'
];

async function fetchWithTimeout(request, timeoutMs) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(request, { signal: controller.signal });
  } finally {
    clearTimeout(timeoutId);
  }
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    for (const asset of PRECACHE_ASSETS) {
      try {
        const assetUrl = new URL(asset, self.registration.scope).href;
        const response = await fetchWithTimeout(
          new Request(assetUrl, { cache: 'reload' }),
          ASSET_TIMEOUT_MS
        );
        if (response && response.ok) await cache.put(assetUrl, response);
      } catch (error) {
        // 初回インストールが不安定な回線でも、成功したアセットは保持する。
        console.warn('[SW] precache skipped:', asset, error);
      }
    }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(
      keys
        .filter(key => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
        .map(key => caches.delete(key))
    );
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // 外部API、Firebase、別オリジンの通信はキャッシュ対象外。
  if (url.origin !== self.location.origin) return;
  if (
    url.pathname.includes('/__/') ||
    /firebase|googleapis|open-meteo|frankfurter/i.test(
      url.hostname + url.pathname
    )
  ) return;

  const isNavigation =
    request.mode === 'navigate' ||
    /\.html?$/.test(url.pathname) ||
    url.pathname.endsWith('/');

  if (isNavigation) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      const cached =
        await cache.match(request) ||
        await cache.match(
          new URL('./index.html', self.registration.scope).href
        ) ||
        await cache.match(
          new URL('./', self.registration.scope).href
        );

      try {
        const network = await fetchWithTimeout(
          request,
          NAVIGATION_TIMEOUT_MS
        );

        if (network && network.ok) {
          try {
            await cache.put(request, network.clone());
          } catch (cacheError) {
            console.warn(
              '[SW] navigation cache write skipped:',
              cacheError
            );
          }
          return network;
        }

        // HTTPエラー時もキャッシュ済みページを優先する。
        return cached || network;

      } catch (error) {
        return cached || new Response(
          'オフラインです。一度インターネットに接続してから、もう一度開いてください。',
          {
            status: 503,
            headers: {
              'Content-Type': 'text/plain; charset=utf-8'
            }
          }
        );
      }
    })());

    return;
  }

  const isStaticAsset =
    /\.(?:css|js|mjs|png|jpe?g|webp|svg|ico|woff2?)$/i
      .test(url.pathname);

  if (!isStaticAsset) return;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(request);

    if (cached) return cached;

    try {
      const response = await fetchWithTimeout(
        request,
        ASSET_TIMEOUT_MS
      );

      if (response && response.ok) {
        try {
          await cache.put(request, response.clone());
        } catch (cacheError) {
          console.warn('[SW] asset cache write skipped:', cacheError);
        }
      }

      return response;

    } catch (error) {
      return cached || new Response(
        'オフラインのため、このファイルを取得できません。',
        {
          status: 504,
          headers: {
            'Content-Type': 'text/plain; charset=utf-8'
          }
        }
      );
    }
  })());
});
