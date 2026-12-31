/*
 * Web-Push display handler, imported into the generated Workbox service worker
 * (vite.config.ts → workbox.importScripts). The generated SW handles precache +
 * navigation fallback; this adds what it doesn't: showing an incoming push,
 * focusing/opening the app when the user taps it, keeping the home-screen badge
 * honest, and re-subscribing when the browser rotates a subscription.
 *
 * Payload shape is what the server sends (shared/push/push.service.js
 * buildPayload — the two files must be changed together):
 *   { title, body, url, tag, renotify, requireInteraction,
 *     badgeCount, actions, data, timestamp }
 *
 * ── WHY `tag` IS USUALLY ABSENT NOW ─────────────────────────────────────────
 *
 * This handler used to receive `tag: <userId>` on every notification, which
 * told the OS "replace the one already showing". Every alert for a user
 * replaced the previous one, so five urgent mails arrived and the phone showed
 * one. The server now sends a tag only where collapsing means something — all
 * activity on ONE mail thread shares `mail:<threadId>` — and pairs it with
 * `renotify` so the replacement still alerts instead of swapping in silently.
 */

/**
 * The unread count on the app icon.
 *
 * This is the safety net under everything else: a banner can be swiped away
 * unread, a phone can be off past the push TTL, a doze can delay a wake. The
 * badge survives all three, so a user who missed the notification still opens
 * their phone to a "4" on the icon.
 *
 * Not supported everywhere (notably iOS Safari, at the time of writing, outside
 * an installed home-screen app), and `setAppBadge` rejects rather than throwing
 * in some builds — so both failure shapes are swallowed. A missing badge is a
 * cosmetic loss; letting it reject would abort the waitUntil and take the
 * notification with it.
 */
function applyBadge(count) {
  try {
    if (typeof count !== "number" || count < 0) return Promise.resolve();
    if (!self.navigator || typeof self.navigator.setAppBadge !== "function") {
      return Promise.resolve();
    }
    const p = count > 0
      ? self.navigator.setAppBadge(count)
      : self.navigator.clearAppBadge();
    return p && typeof p.catch === "function" ? p.catch(() => {}) : Promise.resolve();
  } catch (_e) {
    return Promise.resolve();
  }
}

/*
 * The call ring's own words (calls audit A14, PR-4). The server sends English
 * and `data.kind`; the words are in the language the person uses the app in
 * (`lang` in the payload), else in the device's (`navigator.language`),
 * and the caller's NAME (the title) needs no translation.
 *
 *   kind "call_ring"    a call is ringing for this person ("call" = older server)
 *   kind "call_cancel"  that ring is over: answered, declined, missed, ended
 *   kind "call_test"    Settings → Calls → Test ring
 *   kind "group_ring", "group_cancel"  the same two for a group call: who calls
 *                       which conversation, and how many people are on it
 */
const CALL_STRINGS = {
  en: {
    body: "Incoming call", accept: "Answer", decline: "Decline",
    recorded: "This call is recorded.", notRecorded: "This call is not recorded.",
    answered: "Answered on another device", answeredHere: "Call answered",
    missed: "Missed call", ended: "Call ended",
    colon: ": ", test: "Test ring", testBody: "This device can ring for calls.",
    group: {
      calls: "{name} is calling {group}", callsYou: "{name} is calling you to a group call", someone: "Someone",
      body: "Incoming group call", person: "{n} person", people: "{n} people", accept: "Join",
      missed: "Missed group call", busy: "Group call in progress",
    },
  },
  fr: {
    body: "Appel entrant", accept: "Répondre", decline: "Refuser",
    recorded: "Cet appel est enregistré.", notRecorded: "Cet appel n'est pas enregistré.",
    answered: "Appel pris sur un autre appareil", answeredHere: "Appel pris",
    missed: "Appel manqué", ended: "Appel terminé",
    colon: "\u00a0: ", test: "Sonnerie de test", testBody: "Cet appareil peut sonner pour les appels.",
    group: {
      calls: "{name} appelle {group}", callsYou: "{name} vous appelle pour un appel de groupe", someone: "Quelqu'un",
      body: "Appel de groupe entrant", person: "{n} personne", people: "{n} personnes", accept: "Rejoindre",
      missed: "Appel de groupe manqué", busy: "Appel de groupe en cours",
    },
  },
};

/** The ring cadence on devices that vibrate (Android; iOS ignores it). */
const RING_VIBRATE = [600, 250, 600, 250, 600];

const isGroupKind = (kind) => kind === "group_ring" || kind === "group_cancel";
const isRingKind = (kind) => kind === "call_ring" || kind === "call" || kind === "group_ring";
const isCancelKind = (kind) => kind === "call_cancel" || kind === "group_cancel";

/** The same lines for a group call: its title, its body and its own words. */
function groupWords(words, d) {
  const w = words.group;
  const name = d.caller_name || w.someone;
  const n = Number(d.people) || 0;
  const people = n > 0 ? `, ${(n === 1 ? w.person : w.people).replace("{n}", String(n))}` : "";
  return {
    ...words, accept: w.accept, missed: w.missed, busy: w.busy, body: w.body + people,
    // Split, and not replaced: a name can hold a "$&".
    title: d.channel_name ? w.calls.split("{name}").join(name).split("{group}").join(d.channel_name) : w.callsYou.split("{name}").join(name),
  };
}

/*
 * Safari (and every installed iPhone/iPad app, which runs on WebKit) revokes
 * a push subscription after pushes that show nothing, even with the app on
 * screen. There, a ring or cancel always shows something; elsewhere a
 * visible page takes the ring in-app instead of a notification on top.
 */
function mustShowEveryPush() {
  const ua = String((self.navigator && self.navigator.userAgent) || "");
  return /AppleWebKit/.test(ua) && !/Chrome|Chromium|CriOS|Edg|OPR|Android|Firefox|FxiOS/.test(ua);
}

function windowClients() {
  return self.clients.matchAll({ type: "window", includeUncontrolled: true });
}

function hasVisibleClient(clients) {
  return clients.some((c) => c.visibilityState === "visible" || c.focused === true);
}

function tellClients(clients, message) {
  for (const client of clients) {
    try {
      client.postMessage(message);
    } catch (_e) {
      /* a client can go away between matchAll and postMessage */
    }
  }
}

const conversationUrl = (d) => (d && d.group_id ? `/comms?channel=${d.group_id}` : "/comms");

/*
 * Rings this worker has already seen cancelled, with the line that replaced
 * them. The ring push and its cancel are separate sends and can arrive out of
 * order; a ring that lands after its cancel shows the cancel's line instead of
 * pinning a dead call to the lock screen. In memory only: the race is
 * milliseconds, and the lines' 60 s expiry covers a worker that restarted.
 */
const cancelledRings = new Map();
function rememberCancel(callId, title) {
  if (!callId) return;
  cancelledRings.set(callId, title);
  if (cancelledRings.size > 50) cancelledRings.delete(cancelledRings.keys().next().value);
}

/** Close ring notifications whose window has passed (audit A7): a ring
 *  pinned to the lock screen for hours invites answering a dead call. */
async function closeExpiredRings() {
  try {
    if (typeof self.registration.getNotifications !== "function") return;
    const open = await self.registration.getNotifications();
    const now = Date.now();
    for (const n of open) {
      const d = n.data || {};
      const expires = Date.parse(d.expires_at || "");
      if (isRingKind(d.kind) && Number.isFinite(expires) && expires <= now) n.close();
    }
  } catch (_e) {
    /* nothing to tidy */
  }
}

function missedTitle(d, words) {
  return d && d.caller_name ? `${words.missed}${words.colon}${d.caller_name}` : words.missed;
}

/** A quiet line in place of the ring (same tag, so it replaces it). */
function showRingOutcome(title, tag, d, timestamp) {
  return self.registration.showNotification(title, {
    body: "",
    tag,
    renotify: false,
    requireInteraction: false,
    silent: true,
    timestamp,
    data: { url: conversationUrl(d), kind: "call_cancel", call_id: d.call_id, group_id: d.group_id || null },
    icon: "/icons/app-icon-192.png",
    badge: "/icons/app-icon-192.png",
  });
}

async function handleCallRing(data, words) {
  const d = data.data || {};
  const tag = data.tag || (d.call_id ? `call:${d.call_id}` : undefined);
  const timestamp = typeof data.timestamp === "number" ? data.timestamp : Date.now();
  if (cancelledRings.has(d.call_id)) {
    return showRingOutcome(cancelledRings.get(d.call_id), tag, d, timestamp);
  }
  const clients = await windowClients();
  tellClients(clients, { type: "praxis:call-ring", data: d });
  const expires = Date.parse(d.expires_at || "");
  if (Number.isFinite(expires) && expires <= Date.now()) {
    // Delivered after the ring window (a phone that was off): it was missed.
    return showRingOutcome(missedTitle(d, words), tag, d, timestamp);
  }
  if (hasVisibleClient(clients) && !mustShowEveryPush()) return undefined;
  const actions = Array.isArray(data.actions) && data.actions.length
    ? data.actions.slice(0, 2).map((a) => (words[a.action] ? { ...a, title: words[a.action] } : a))
    : [{ action: "accept", title: words.accept }, { action: "decline", title: words.decline }];
  // The caller changed whether the call is recorded while it rings: the words
  // change under the same tag, and the phone does not buzz for it.
  const quiet = data.renotify === false;
  const said = typeof d.recording === "boolean" ? `${words.body}. ${d.recording ? words.recorded : words.notRecorded}` : words.body;
  return self.registration.showNotification(words.title || data.title || words.body, {
    body: said,
    tag,
    renotify: !quiet,
    requireInteraction: true,
    vibrate: quiet ? undefined : Array.isArray(data.vibrate) && data.vibrate.length ? data.vibrate : RING_VIBRATE,
    timestamp,
    actions,
    data: { url: data.url || `/comms?ring=${d.call_id}`, ...d, kind: isGroupKind(d.kind) ? "group_ring" : "call_ring" },
    icon: "/icons/app-icon-192.png",
    badge: "/icons/app-icon-192.png",
  });
}

async function handleCallCancel(data, words) {
  const d = data.data || {};
  const tag = data.tag || (d.call_id ? `call:${d.call_id}` : undefined);
  const clients = await windowClients();
  tellClients(clients, { type: "praxis:call-cancel", data: d });
  const visible = hasVisibleClient(clients);
  let title = words.ended;
  if (d.outcome === "answered") title = visible ? words.answeredHere : words.answered;
  else if (d.outcome === "missed") title = missedTitle(d, words);
  // On another call now: the group goes on without ringing this person.
  else if (d.outcome === "busy" && words.busy) title = words.busy;
  rememberCancel(d.call_id, title);
  if (visible && !mustShowEveryPush()) {
    if (tag && typeof self.registration.getNotifications === "function") {
      const open = await self.registration.getNotifications({ tag });
      for (const n of open) n.close();
    }
    return undefined;
  }
  const timestamp = typeof data.timestamp === "number" ? data.timestamp : Date.now();
  return showRingOutcome(title, tag, d, timestamp);
}

async function handleCallTest(data, words) {
  const clients = await windowClients();
  // `nonce`: Comms → Setup → Test calls matches the echo to its run (PR-7).
  const nonce = data && data.data && data.data.nonce;
  tellClients(clients, nonce ? { type: "praxis:call-test", nonce: String(nonce) } : { type: "praxis:call-test" });
  // Always shown: the test is whether this device can SHOW a ring.
  return self.registration.showNotification(words.test, {
    body: words.testBody,
    tag: data.tag || "call:test",
    renotify: true,
    requireInteraction: false,
    vibrate: RING_VIBRATE,
    timestamp: Date.now(),
    data: { url: data.url || "/settings/calls", kind: "call_test" },
    icon: "/icons/app-icon-192.png",
    badge: "/icons/app-icon-192.png",
  });
}

/*
 * The call-summary push (calls audit A11). The server sends English plus
 * `data.kind = "call_summary"` and the facts; the sentence is rebuilt here in
 * the reader's language, with a day-first date in the device's own timezone.
 */
const CALL_SUMMARY_STRINGS = {
  en: { title: "Call summary ready", with: "Your call with {name}", plain: "Your call", group: "Your group call", when: " on {date} at {time}", tail: ". Review and send the summary." },
  fr: { title: "Résumé d'appel prêt", with: "Votre appel avec {name}", plain: "Votre appel", group: "Votre appel de groupe", when: " le {date} à {time}", tail: ". Relisez et envoyez le résumé." },
};

function callSummaryText(d, lang) {
  const w = CALL_SUMMARY_STRINGS[lang] || CALL_SUMMARY_STRINGS.en;
  const locale = lang === "fr" ? "fr-FR" : "en-GB";
  let when = "";
  const at = d.ended_at ? new Date(d.ended_at) : null;
  if (at && !Number.isNaN(at.getTime())) {
    const date = new Intl.DateTimeFormat(locale, { day: "2-digit", month: "2-digit", year: "numeric" }).format(at);
    const time = new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at);
    when = w.when.replace("{date}", date).replace("{time}", time);
  }
  const secs = Number(d.duration_seconds) || 0;
  const minutes = secs > 0 ? ` (${Math.max(1, Math.round(secs / 60))} min)` : "";
  const who = d.group ? w.group : d.peer_name ? w.with.replace("{name}", d.peer_name) : w.plain;
  return { title: w.title, body: who + when + minutes + w.tail };
}

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (_e) {
    data = { title: "Notification", body: event.data ? event.data.text() : "" };
  }
  const lang = String(data.lang || (self.navigator && self.navigator.language) || "en").slice(0, 2);
  const kind = data.data && data.data.kind;
  const words = CALL_STRINGS[lang] || CALL_STRINGS.en;
  const callWords = isGroupKind(kind) ? groupWords(words, data.data) : words;

  if (isRingKind(kind) || isCancelKind(kind) || kind === "call_test") {
    const handle = isRingKind(kind) ? handleCallRing : isCancelKind(kind) ? handleCallCancel : handleCallTest;
    event.waitUntil(
      closeExpiredRings()
        .then(() => handle(data, callWords))
        .catch(() => undefined)
        .then(() => applyBadge(data.badgeCount)),
    );
    return;
  }

  const summary = kind === "call_summary" ? callSummaryText(data.data, lang) : null;
  const title = (summary && summary.title) || data.title || "Praxis LS";
  const options = {
    body: summary ? summary.body : data.body || "",
    tag: data.tag || undefined,
    // Only meaningful alongside a tag. Without it, a replacing notification
    // updates in place with no sound or vibration — indistinguishable, to
    // someone whose phone is in their pocket, from never having arrived.
    renotify: data.tag ? Boolean(data.renotify) : false,
    // Keeps the notification on screen until it is acted on, rather than
    // auto-dismissing. Reserved for HIGH priority by the server; on a
    // notification nobody has to act on it is just something to swipe away.
    requireInteraction: Boolean(data.requireInteraction),
    // Sent only for an INTERRUPT notification (server: notification.service
    // deliverOutbound). A pattern rather than a boolean because the boolean
    // form is deprecated, and `undefined` rather than `[]` because an empty
    // array is a valid "vibrate for zero milliseconds" that some builds honour
    // by cancelling an in-flight pattern.
    vibrate: Array.isArray(data.vibrate) && data.vibrate.length ? data.vibrate : undefined,
    // The time the EVENT happened, not the time the phone woke up to hear
    // about it. A push delayed twenty minutes by doze otherwise timestamps
    // itself as "now" and misrepresents when the mail actually landed.
    timestamp: typeof data.timestamp === "number" ? data.timestamp : Date.now(),
    data: {
      url: data.url || "/notifications",
      ...(data.data || {}),
    },
    // Per-tenant icons, rendered from that tenant's branding by the API
    // (src/routes/pwa.js) and resolved by Host — subdomain-per-tenant means
    // these paths are already this workspace's own.
    icon: "/icons/app-icon-192.png",
    badge: "/icons/app-icon-192.png",
  };
  // Up to two, because that is what a notification shade will actually render.
  if (Array.isArray(data.actions) && data.actions.length) {
    options.actions = data.actions.slice(0, 2);
  }

  event.waitUntil(
    closeExpiredRings().then(() =>
      Promise.all([
        self.registration.showNotification(title, options),
        applyBadge(data.badgeCount),
      ]),
    ),
  );
});

/**
 * Focus an open window and let the page act (no navigation, so a call live in
 * that window is not dropped); otherwise open one at `url`.
 */
async function focusAndTell(message, url) {
  const clients = await windowClients();
  for (const client of clients) {
    if (!("focus" in client)) continue;
    try {
      await client.focus();
    } catch (_e) {
      /* focusing can be refused; the message still lands */
    }
    client.postMessage(message);
    return undefined;
  }
  if (self.clients.openWindow) return self.clients.openWindow(url);
  return undefined;
}

/** A tap on a ring: Answer, Decline or the body (audit A8, PR-4 step 7). */
function ringClick(d, action) {
  const expires = Date.parse(d.expires_at || "");
  if (Number.isFinite(expires) && expires <= Date.now()) {
    // The ring is over: open the conversation, not a dead call.
    const url = conversationUrl(d);
    return focusAndTell({ type: "praxis:navigate", url }, url);
  }
  const act = action === "accept" || action === "decline" ? action : null;
  const q = new URLSearchParams({ ring: d.call_id });
  if (act) q.set("act", act);
  return focusAndTell({ type: "praxis:call-action", call_id: d.call_id, act }, `/comms?${q.toString()}`);
}

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  // "dismiss" is an explicit "I have seen this and I am not opening it".
  // Focusing the app anyway would be the opposite of what was asked.
  if (event.action === "dismiss") return;

  const d = event.notification.data || {};
  if (isRingKind(d.kind) && d.call_id) {
    event.waitUntil(ringClick(d, event.action));
    return;
  }
  if (d.kind === "call_cancel" || d.kind === "call_test") {
    const url = d.url || "/comms";
    event.waitUntil(focusAndTell({ type: "praxis:navigate", url }, url));
    return;
  }

  event.waitUntil(openInApp(d.url));
});

/**
 * A path on THIS origin, or the inbox — a notification never sends the app
 * somewhere else, whatever its payload says.
 */
function appUrl(raw) {
  try {
    const u = new URL(raw || "/notifications", self.location.origin);
    if (u.origin !== self.location.origin) return "/notifications";
    return u.pathname + u.search + u.hash;
  } catch (_e) {
    return "/notifications";
  }
}

/**
 * Ask one window to open `url` itself, inside the SPA, and wait for it to say
 * it did. The page's app-wide listener (lib/open-in-app.ts) answers on the
 * port; a page that predates it, or is frozen, never answers, and that silence
 * is what sends the worker to its fallback.
 */
function askToOpen(client, url, waitMs) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      resolve(ok);
    };
    try {
      const channel = new MessageChannel();
      channel.port1.onmessage = (e) => finish(!!(e.data && e.data.ok));
      client.postMessage({ type: "praxis:navigate", url }, [channel.port2]);
    } catch (_e) {
      finish(false);
      return;
    }
    setTimeout(() => finish(false), waitMs);
  });
}

/**
 * A tap on an ordinary notification (tenant review of 29 Sep 2026, item 1.6).
 *
 * It used to call `client.navigate(url)` and swallow the rejection — and a
 * navigate is refused for a window this worker does not control, so with the
 * app open the tap brought it forward on the page it was already on. The
 * portal's worker had it right (`postMessage`, the page routes itself), and
 * this is that pattern: focus, ask the page to open the place without a
 * reload, and only if no window answers fall back to navigating it — and if
 * that is refused too, a new window. With no window at all, a new window.
 */
async function openInApp(rawUrl) {
  const url = appUrl(rawUrl);
  const clients = await windowClients();
  for (const client of clients) {
    if (!("focus" in client)) continue;
    try {
      await client.focus();
    } catch (_e) {
      /* focusing can be refused; the page can still open the place */
    }
    if (await askToOpen(client, url, 1500)) return undefined;
    try {
      if (typeof client.navigate === "function") {
        await client.navigate(url);
        return undefined;
      }
    } catch (_e) {
      /* not ours to navigate — a new window is the last resort */
    }
    break;
  }
  if (self.clients.openWindow) return self.clients.openWindow(url);
  return undefined;
}

/**
 * The browser has replaced this device's subscription — which it does on its
 * own schedule, when a push service rotates keys or expires an endpoint.
 *
 * The old endpoint stops working at that moment. Until the server hears about
 * the new one, this device is silently unreachable: no error anywhere, just a
 * phone that has quietly stopped receiving notifications.
 *
 * Re-subscribing here restores the browser side. The SERVER side needs an
 * authenticated call, and a service worker holds no session — access tokens
 * live in the page, not here — so it cannot make one. Instead the new
 * subscription is handed to any open tab, and `registerPushSync` in the client
 * (components/pwa/push-sync.ts) re-registers it on the next app load whether a
 * tab was open or not. That is what closes the loop, and it is why that sync
 * runs on every boot rather than only when the user visits Settings.
 */
/**
 * Read this device's rotation token out of IndexedDB.
 *
 * Written by the page at subscribe time (lib/push-token-store.ts) precisely so
 * that this context can read it: a service worker has no `localStorage` and no
 * session, and IndexedDB is the only store both sides share. Resolves null on
 * any failure — the caller then leaves the repair to the next app boot.
 */
function readRotationToken() {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === "undefined") return resolve(null);
      const open = indexedDB.open("praxis-push", 1);
      open.onupgradeneeded = () => {
        // The page normally creates this. If we got here first there is no
        // token to find, but the store must exist or the read below throws.
        if (!open.result.objectStoreNames.contains("tokens")) {
          open.result.createObjectStore("tokens");
        }
      };
      open.onerror = () => resolve(null);
      open.onblocked = () => resolve(null);
      open.onsuccess = () => {
        try {
          const req = open.result.transaction("tokens", "readonly")
            .objectStore("tokens").get("rotation");
          req.onsuccess = () => resolve(req.result || null);
          req.onerror = () => resolve(null);
        } catch (_e) {
          resolve(null);
        }
      };
    } catch (_e) {
      resolve(null);
    }
  });
}

/** Persist the replacement token the server hands back after a rotation. */
function writeRotationToken(token) {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === "undefined" || !token) return resolve();
      const open = indexedDB.open("praxis-push", 1);
      open.onupgradeneeded = () => {
        if (!open.result.objectStoreNames.contains("tokens")) {
          open.result.createObjectStore("tokens");
        }
      };
      open.onerror = () => resolve();
      open.onblocked = () => resolve();
      open.onsuccess = () => {
        try {
          const req = open.result.transaction("tokens", "readwrite")
            .objectStore("tokens").put(token, "rotation");
          req.onsuccess = () => resolve();
          req.onerror = () => resolve();
        } catch (_e) {
          resolve();
        }
      };
    } catch (_e) {
      resolve();
    }
  });
}

/**
 * The browser has replaced this device's subscription — which it does on its
 * own schedule, when a push service rotates keys or expires an endpoint.
 *
 * The old endpoint stops working at that moment, and nothing reports it: the
 * server keeps sending to a dead address, the phone keeps not receiving, and
 * neither side sees an error. The device just goes quiet.
 *
 * ── WHY THIS CAN RE-REGISTER WITHOUT A SESSION ──────────────────────────────
 *
 * `/notifications/push/subscribe` is authenticated, and a worker cannot reach
 * the Bearer token that lives in the page. So the repair used to wait for the
 * user to next open the app — and the reason they were not opening it was that
 * their notifications had stopped. The fix was gated behind the thing it broke.
 *
 * `/notifications/push/rotate` is public and authorised by a single-use token
 * this device was given when it subscribed, kept in IndexedDB, which the server
 * stores only as a SHA-256. Possession proves same-device; nothing else about
 * the caller is trusted, and the server answers identically for an unknown,
 * spent or deleted token so it cannot be probed.
 *
 * The boot-time sync in the client remains the backstop for every case this
 * cannot cover — no token stored, IndexedDB unavailable, the device offline at
 * the moment it rotated.
 */
/**
 * Report a failure from inside the service worker.
 *
 * The page's reporter (src/lib/error-reporting.ts) cannot run here: a worker
 * has no window and may be alive while no tab is open. Same endpoint, same
 * body shape, `surface: "service-worker"`. Best-effort and never throws, and
 * a device that is offline (the usual reason a refresh failed) sends nothing.
 */
function reportFromWorker(err, where) {
  try {
    if (self.navigator && self.navigator.onLine === false) return;
    const e = err || {};
    fetch("/api/client-errors", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      keepalive: true,
      body: JSON.stringify({
        kind: "worker",
        surface: "service-worker",
        severity: "warning",
        name: String(e.name || "Error").slice(0, 100),
        message: String(e.message || e).slice(0, 500),
        stack: e.stack ? String(e.stack).slice(0, 4000) : undefined,
        route: where,
        detail: { where: where },
      }),
    }).catch(() => {
      /* @silent:teardown — a report that cannot be sent has nowhere to go */
    });
  } catch (_ignored) {
    /* @silent:teardown — reporting must never fail the worker */
  }
}

self.addEventListener("pushsubscriptionchange", (event) => {
  event.waitUntil(
    (async () => {
      try {
        const old = event.oldSubscription || (await self.registration.pushManager.getSubscription());
        const key =
          (event.newSubscription && event.newSubscription.options
            && event.newSubscription.options.applicationServerKey)
          || (old && old.options && old.options.applicationServerKey);
        const sub =
          event.newSubscription
          || (key
            ? await self.registration.pushManager.subscribe({
              userVisibleOnly: true,
              applicationServerKey: key,
            })
            : null);
        if (!sub) return;

        const token = await readRotationToken();
        if (token) {
          // `/api/tenant/...`, not `/api/...`. The tenant surface is mounted
          // under /tenant (routes/index.js) and the client's `tenant()` helper
          // adds that segment for every other call — a worker composing the URL
          // by hand has to add it too. Getting this wrong 404s, and because
          // everything in here is swallowed by design that would have been a
          // rotation repair which never once worked and never once complained.
          const res = await fetch("/api/tenant/notifications/push/rotate", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ rotation_token: token, subscription: sub.toJSON() }),
          });
          if (res.ok) {
            // Single-use: the server issued a replacement, and without storing
            // it the NEXT rotation has nothing to present.
            const body = await res.json().catch(() => null);
            const next = body && body.data && body.data.rotation_token;
            if (next) await writeRotationToken(next);
          }
        }

        // Tell any open tab either way. When the rotation call succeeded this
        // lets the page refresh what it shows; when it did not, the page's own
        // authenticated re-registration is the fallback.
        const clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
        for (const client of clients) {
          client.postMessage({
            type: "PUSH_SUBSCRIPTION_CHANGED",
            subscription: sub.toJSON(),
            oldEndpoint: old ? old.endpoint : null,
          });
        }
      } catch (e) {
        /* The boot-time sync in the client is the backstop, and it runs
           regardless. But the device may not be opened for days, so the
           failure is reported from here (audit 08/12/2026). */
        reportFromWorker(e, "push subscription refresh");
      }
    })(),
  );
});

/**
 * The page telling us the badge has changed — the user read their
 * notifications, so the number on the icon should follow. Sent by the client
 * (lib/app-badge.ts); the worker owns the badge because on some platforms only
 * the service worker's origin-scoped call sticks once the app is closed.
 */
self.addEventListener("message", (event) => {
  const msg = event.data;
  if (!msg || msg.type !== "SET_APP_BADGE") return;
  event.waitUntil(applyBadge(msg.count));
});
