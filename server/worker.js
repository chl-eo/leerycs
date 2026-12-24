const bundle = 'library-shell-__VERSION__'
const files = __FILES__
self.addEventListener('install', event => {
  event.waitUntil(caches.open(bundle).then(cache => cache.addAll(files)).then(() => self.skipWaiting()))
})
self.addEventListener('activate',event=>{
  event.waitUntil(caches.keys().then(keys=>Promise.all(keys
    .filter(key=>key.startsWith('library-shell-') && key!==bundle)
    .map(key=>caches.delete(key)))).then(()=>self.clients.claim()))
})
self.addEventListener('fetch',event=>{
  const url=new URL(event.request.url)
  const path=url.pathname==='/'?'/index.html':url.pathname
  if(event.request.method!=='GET' || url.origin!==self.location.origin || !files.includes(path)) return
  // On the computer the running service is the source of truth, even without
  // a network adapter. A stopped service can still show the cached recovery UI.
  if(url.hostname==='127.0.0.1' && path==='/index.html') {
    event.respondWith(fetch(event.request).catch(async()=>{
      const cached=await caches.open(bundle)
      return await cached.match(path) || Response.error()
    }))
    return
  }
  event.respondWith(caches.open(bundle).then(cache=>cache.match(path)).then(hit=>hit || fetch(event.request)))
})
