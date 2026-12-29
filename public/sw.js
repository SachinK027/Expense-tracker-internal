// Phone notifications only. This file deliberately does not cache pages, so new deploys are never held back.
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))

self.addEventListener('push', (event) => {
  let data = {}
  try {
    data = event.data ? event.data.json() : {}
  } catch {
    data = {}
  }
  event.waitUntil(
    self.registration.showNotification(data.title || 'Hisaab', {
      body: data.body || 'You have a new update',
      icon: '/icon-192.png',
      badge: '/badge-96.png',
      tag: data.id,
      data: { link: data.link },
    })
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const link = event.notification.data && event.notification.data.link
  const path = typeof link === 'string' && /^\/(?!\/)/.test(link) ? link : '/notifications'
  const url = new URL(path, self.location.origin).href
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window' })
      for (const client of windows) {
        try {
          await client.navigate(url)
          return await client.focus()
        } catch {
          // That tab can't be reused, try the next one
        }
      }
      return self.clients.openWindow(url)
    })()
  )
})
