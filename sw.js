'use strict';
// Service worker de « Tri des mails » : il ne fait QUE afficher les notifications.
// Aucun cache, aucune interception des requêtes : l'appli se met toujours à jour normalement.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));

self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (err) { d = {}; }
  const s = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
  // iOS affiche déjà le nom de l'appli : un titre « Tri des mails » ferait doublon, on met alors le texte en titre.
  let title = s(d.title, 120).trim(), body = s(d.body, 400);
  if (!title || /^tri( des mails)?$/i.test(title)) { title = body || 'Nouvelle notification'; body = ''; }
  const opts = { body: body, icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', data: {} };
  // Pas d'étiquette (tag) : sur iPhone, une notification qui porte le même tag qu'une précédente encore affichée
  // la remplace sans bannière ni son. Chaque notification arrive donc comme une nouvelle.
  const jobs = [self.registration.showNotification(title, opts)];
  const nav = self.navigator;
  if (Number.isInteger(d.badge) && d.badge >= 0 && d.badge < 1000 && nav && nav.setAppBadge) jobs.push(d.badge ? nav.setAppBadge(d.badge) : nav.clearAppBadge());
  e.waitUntil(Promise.all(jobs.map(p => Promise.resolve(p).catch(() => {}))));
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const w of wins) if (new URL(w.url).origin === self.location.origin && 'focus' in w) return w.focus();
    return self.clients.openWindow(self.registration.scope);
  })());
});
