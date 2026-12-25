// Yakodiay : service worker
// - pages : réseau d'abord (toujours la dernière version), copie de secours hors ligne
// - fichiers de l'app (js, css, images) : copie locale, mise à jour en arrière-plan
// - Supabase (données) n'est jamais mis en cache ici
const CACHE = 'yakodiay-v3';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== 'yak-notif').map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;

  if (req.mode === 'navigate') {
    event.respondWith(
      // no-cache : demande toujours au serveur la dernière version (évite les 10 min de cache de GitHub)
      fetch(new Request(req.url, { cache: 'no-cache', credentials: 'same-origin' }))
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put('./', copy));
          return res;
        })
        .catch(() => caches.match('./')),
    );
    return;
  }

  event.respondWith(
    caches.open(CACHE).then((cache) =>
      cache.match(req).then((cached) => {
        const fresh = fetch(req)
          .then((res) => {
            if (res.ok) cache.put(req, res.clone());
            return res;
          })
          .catch(() => cached);
        return cached || fresh;
      }),
    ),
  );
});

// ---- Notifications ---------------------------------------------------------
const NOTIF_CACHE = 'yak-notif';
const SNAP = './__yak-notif.json';
const SEEN = './__yak-notif-seen.json';

async function readJson(cache, key, fallback) {
  try {
    const r = await cache.match(key);
    return r ? await r.json() : fallback;
  } catch (e) {
    return fallback;
  }
}

// Rappels datés (relances, dettes) : affichés à leur date, même quand l'appli est fermée
async function showDueReminders() {
  const cache = await caches.open(NOTIF_CACHE);
  const snap = await readJson(cache, SNAP, null);
  if (!snap || !snap.prefs || !snap.prefs.on) return;
  const seen = await readJson(cache, SEEN, {});
  const today = new Date().toISOString().slice(0, 10);
  for (const it of snap.items || []) {
    if (it.date > today || seen[it.key] || snap.prefs[it.cat] === false) continue;
    await self.registration.showNotification(it.title, {
      body: it.body, tag: it.key, icon: './icon-192.png', badge: './icon-192.png', data: { tab: it.cat },
    });
    seen[it.key] = Date.now();
  }
  await cache.put(SEEN, new Response(JSON.stringify(seen), { headers: { 'Content-Type': 'application/json' } }));
}

self.addEventListener('periodicsync', (event) => {
  if (event.tag === 'yak-daily') event.waitUntil(showDueReminders());
});
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'yak-check-reminders') event.waitUntil(showDueReminders());
});

// Notification push envoyée par le serveur (même appli fermée)
self.addEventListener('push', (event) => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch (e) { d = { body: event.data ? event.data.text() : '' }; }
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    // appli ouverte à l'écran : elle affiche déjà le message, pas de doublon
    if (list.some((c) => c.visibilityState === 'visible' && c.focused)) return undefined;
    return self.registration.showNotification(d.title || 'Yaltris', {
      body: d.body || '',
      icon: './icon-192.png',
      badge: './icon-192.png',
      tag: 'push-' + (d.tab || 'messages'),
      renotify: true,
      data: { tab: d.tab || 'messages' },
    });
  }));
});

// Toucher une notification ouvre l'appli sur le bon onglet
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const tab = (event.notification.data && event.notification.data.tab) || 'sale';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const c of list) {
        if ('focus' in c) {
          c.postMessage({ type: 'yak-open-tab', tab });
          return c.focus();
        }
      }
      return self.clients.openWindow('./?tab=' + encodeURIComponent(tab));
    }),
  );
});
