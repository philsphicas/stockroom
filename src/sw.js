self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(files)))
})
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith('shell-') && key !== cacheName) await caches.delete(key)
    }
    await self.clients.claim()
  })())
})
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url)
  if (url.origin !== location.origin || event.request.method !== 'GET') return
  if (files.includes(url.pathname)) {
    event.respondWith(caches.open(cacheName).then(async cache =>
      await cache.match(url.pathname) || fetch(event.request)))
  } else if (url.pathname.startsWith('/api/photos/')) {
    event.respondWith(caches.open('photos').then(async cache => {
      const photo = await cache.match(event.request)
      if (photo?.headers.get('X-Stockroom-Photo') === 'jpeg') return photo
      const response = await fetch(event.request)
      if (event.request.destination === 'image' && response.ok && response.headers.get('X-Stockroom-Photo') === 'jpeg') {
        await cache.put(event.request, response.clone()).catch(error => console.warn('Photo not saved offline', error))
      }
      return response
    }))
  }
})
