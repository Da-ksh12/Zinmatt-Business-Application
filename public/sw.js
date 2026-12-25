// Minimal push service worker (Phase 9, brief section 20). No caching/
// offline support -- this exists solely to receive a push event and show a
// notification, and to route a click to the right in-app page. It never
// runs unless a push subscription was created via an explicit
// "Enable notifications" action (see src/services/notifications/pushService.ts).

self.addEventListener('push', (event) => {
  let data = {}
  try {
    data = event.data ? event.data.json() : {}
  } catch {
    data = { title: 'Zinmatt', body: event.data ? event.data.text() : '' }
  }

  const title = data.title || 'Zinmatt'
  const options = {
    body: data.body || '',
    icon: '/apple-touch-icon.png',
    data: { actionUrl: data.action_url || data.actionUrl || '/' },
  }

  event.waitUntil(self.registration.showNotification(title, options))
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const actionUrl = event.notification.data?.actionUrl || '/'

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ('focus' in client) {
          client.navigate(actionUrl)
          return client.focus()
        }
      }
      if (self.clients.openWindow) return self.clients.openWindow(actionUrl)
    }),
  )
})
