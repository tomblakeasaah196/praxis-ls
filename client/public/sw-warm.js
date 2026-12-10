/*
 * The rest of the build, fetched in the background (APP-01, 10/12/2026).
 *
 * Imported into the generated Workbox service worker (vite.config.ts →
 * workbox.importScripts). Since APP-01 the service worker precaches only the
 * start-up files, so a new version is announced as soon as THEY are down
 * (client/config/precache.ts). This puts the other screens' scripts and
 * stylesheets into the same cache afterwards, quietly, so that:
 *
 *   - a screen never opened still opens offline, as it did when everything was
 *     precached; and
 *   - a tab left on the OLD build after a deploy can still open its screens:
 *     the server no longer has the old files, but this cache does.
 *
 * It runs only when the open app asks (`{ type: "PRAXIS_WARM" }`, sent once the
 * page has been idle for a while; lib/build-watch.ts), never on install, so it
 * cannot hold up the banner or the update. A few files at a time, each failure
 * ignored: a file it misses is fetched when its screen opens, as any other.
 *
 * THE CACHE STAYS SMALL. It keeps the current build's list and the one before
 * it, and deletes anything named by neither. Two builds, not one, because the
 * tab on the old build is exactly who needs the old files.
 */
/* eslint-disable no-restricted-globals */
(function () {
  var CACHE = "praxis-assets";
  var LISTS = "/__praxis-warm/lists";
  var BATCH = 4;
  var running = null;

  function readLists(cache) {
    return cache.match(LISTS).then(function (r) {
      return r ? r.json() : { current: [], previous: [] };
    }).catch(function () {
      return { current: [], previous: [] };
    });
  }

  function warm() {
    return Promise.all([
      caches.open(CACHE),
      fetch("/asset-list.json", { cache: "no-store", credentials: "same-origin" }).then(function (r) {
        if (!r.ok) throw new Error("asset list " + r.status);
        return r.json();
      }),
    ]).then(function (got) {
      var cache = got[0];
      var list = Array.isArray(got[1]) ? got[1] : [];
      return readLists(cache).then(function (lists) {
        var same = lists.current.length === list.length && lists.current.every(function (u, i) { return u === list[i]; });
        var next = same ? lists : { current: list, previous: lists.current };
        var keep = new Set(next.current.concat(next.previous));
        return cache.keys().then(function (keys) {
          var have = new Set();
          var drop = [];
          keys.forEach(function (req) {
            var p = new URL(req.url).pathname;
            if (p === LISTS) return;
            if (keep.has(p)) have.add(p);
            else drop.push(cache.delete(req));
          });
          var todo = list.filter(function (u) { return !have.has(u); });
          var i = 0;
          function step() {
            if (i >= todo.length) return Promise.resolve();
            var chunk = todo.slice(i, i + BATCH);
            i += BATCH;
            return Promise.all(chunk.map(function (u) {
              return fetch(u, { credentials: "same-origin" }).then(function (r) {
                if (r.ok) return cache.put(u, r);
                return undefined;
              }).catch(function () { return undefined; });
            })).then(step);
          }
          return Promise.all(drop).then(step).then(function () {
            return cache.put(LISTS, new Response(JSON.stringify(next), { headers: { "Content-Type": "application/json" } }));
          });
        });
      });
    }).catch(function () {
      /* the next page load asks again */
    });
  }

  self.addEventListener("message", function (event) {
    if (!event.data || event.data.type !== "PRAXIS_WARM") return;
    if (!running) {
      running = warm().then(function () { running = null; }, function () { running = null; });
    }
    if (event.waitUntil) event.waitUntil(running);
  });
})();
