// Clear obsolete application caches. Never cache portal data, booking scripts or API replies.
self.addEventListener('install',()=>self.skipWaiting());
self.addEventListener('activate',event=>event.waitUntil((async()=>{
 for(const key of await caches.keys())if(key.startsWith('c-a-driver-pwa-'))await caches.delete(key);
 await self.clients.claim();
})()));
// Network-only for all requests; offline access is intentionally unavailable.
