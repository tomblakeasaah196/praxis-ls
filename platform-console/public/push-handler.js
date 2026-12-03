/*
 * Web Push for the admin console, imported into the generated service worker
 * (vite.config.ts, workbox.importScripts). It shows an alert, opens the console
 * on the right page when the alert is tapped, and keeps the app icon's count.
 *
 * The payload is what src/shared/push/push.service.js buildPayload sends:
 *   { title, body, url, tag, renotify, requireInteraction, vibrate, badgeCount, data, timestamp }
 * Change the two together.
 */
self.addEventListener("push", (event) => {
  let p = {};
  try {
    p = event.data ? event.data.json() : {};
  } catch (_e) {
    p = { title: "Praxis LS Admin", body: event.data ? event.data.text() : "" };
  }
  const title = p.title || "Praxis LS Admin";
  const options = {
    body: p.body || "",
    // The app icon, and the alpha-only cube Android draws in the status bar.
    icon: "/icons/praxis-ls-192.png",
    badge: "/icons/praxis-ls-badge-96.png",
    tag: p.tag || undefined,
    renotify: Boolean(p.tag && p.renotify),
    requireInteraction: Boolean(p.requireInteraction),
    vibrate: Array.isArray(p.vibrate) ? p.vibrate : undefined,
    timestamp: p.timestamp || Date.now(),
    data: { url: p.url || "/#/overview", ...(p.data || {}) },
  };
  const badge =
    typeof p.badgeCount === "number" && self.navigator && self.navigator.setAppBadge
      ? Promise.resolve(p.badgeCount > 0 ? self.navigator.setAppBadge(p.badgeCount) : self.navigator.clearAppBadge()).catch(() => undefined)
      : Promise.resolve();
  event.waitUntil(Promise.all([self.registration.showNotification(title, options), badge]));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL((event.notification.data && event.notification.data.url) || "/#/overview", self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((wins) => {
      for (const w of wins) {
        if (new URL(w.url).origin === self.location.origin && "focus" in w) {
          return w.focus().then((f) => (f && "navigate" in f ? f.navigate(target) : f));
        }
      }
      return self.clients.openWindow ? self.clients.openWindow(target) : undefined;
    }),
  );
});
