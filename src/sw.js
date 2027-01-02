self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName)
    await cache.addAll(files.map(path => new Request(path, { cache: 'reload' })))
    await self.skipWaiting()
  })())
})
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    // An editor still using the previous bundle can lazy-load its barcode scanner.
    const previous = (await caches.keys()).filter(key => key.startsWith('shell-') && key !== cacheName)
    for (const key of previous.slice(0, -1)) await caches.delete(key)
    await self.clients.claim()
  })())
})
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url)
  if (url.origin !== location.origin || event.request.method !== 'GET') return
  if (files.includes(url.pathname)) {
    event.respondWith(caches.open(cacheName).then(async cache =>
      await cache.match(url.pathname) || fetch(event.request)))
  } else if (url.pathname.startsWith('/assets/')) {
    event.respondWith(caches.match(event.request).then(cached => cached || fetch(event.request)))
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
