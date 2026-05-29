// FILE: public/sw.js
// PURPOSE: Service worker dinonaktifkan agar file JS patch terbaru tidak tertahan cache.
// INPUTS: request browser.
// OUTPUTS: network response.
// DEPENDENCIES: none.
// TEST: refresh browser.
// JANGAN MODIFIKASI fungsi ini tanpa update test terkait
self.addEventListener('install', event => self.skipWaiting())
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  )
})
self.addEventListener('fetch', event => {
  event.respondWith(fetch(event.request))
})
