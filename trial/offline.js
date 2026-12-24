const name = 's02-__VERSION__'
const files = __FILES__
self.addEventListener('install', event => {
  event.waitUntil(caches.open(name).then(cache => cache.addAll(files)).then(() => self.skipWaiting()))
})
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('s02-') && k !== name)
    .map(k => caches.delete(k)))).then(() => self.clients.claim()))
})
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url)
  const path = url.pathname === '/' ? '/index.html' : url.pathname
  if (url.origin !== location.origin || !files.includes(path)) return
  event.respondWith(caches.open(name).then(cache => cache.match(path)).then(hit => hit || fetch(event.request)))
})
