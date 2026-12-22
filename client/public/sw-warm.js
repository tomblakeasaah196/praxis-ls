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
 *   - a tab left on the OLD build after a deploy can still open its screens,
 *     online or off.
 *
 * It runs only when the open app asks (`{ type: "PRAXIS_WARM", build }`, sent
 * once the page has been idle for a while; lib/build-watch.ts), never on
 * install, so it cannot hold up the banner or the update. A few files at a
 * time, each failure ignored: a file it misses is fetched when its screen
 * opens, as any other.
 *
 * WHICH BUILDS ARE KEPT (16/12/2026, owner: 7 days). It used to keep the
 * SERVER's two newest lists (`/asset-list.json`, read at each warm), not the
 * list of the build a tab runs. With several deploys a day, a tab two deploys
 * behind had its own screens deleted from the device and could not open them
 * offline. Now the page names the build it runs, and each build's own list is
 * read from beside its entry script (`/assets/index-AbC123.files.json`, kept on
 * the server 7 days after a deploy). The device keeps the files of every build
 * a tab on it has asked for in the last KEEP_MS, plus the server's newest (so
 * the next version opens offline once the person updates), and deletes the
 * rest. Each later version adds only the files that changed.
 *
 * IT GIVES WAY TO AN UPDATE (22/12/2026). A browser lets a new version take
 * over only when the running worker has nothing left to do, so a download in
 * progress held the update back and the Update button reloaded into the old
 * version. The page sends `{ type: "PRAXIS_WARM_STOP" }` before it hands over
 * (lib/pwa-update.ts): the files under way are dropped, and the next page load
 * asks for them again.
 */
(function () {
  var CACHE = "praxis-assets";
  var LISTS = "/__praxis-warm/lists";
  /** The server's current build, as /asset-list.json names it. */
  var NEWEST = "server:newest";
  var KEEP_MS = 7 * 24 * 60 * 60 * 1000;
  var BATCH = 4;
  var BUILD = /^\/assets\/[A-Za-z0-9_-][A-Za-z0-9._-]*\.js$/;
  var running = null;
  var queued = [];
  /** Aborted by PRAXIS_WARM_STOP; a later request to warm starts a new one. */
  var halt = new AbortController();

  function fetchList(url, signal) {
    return fetch(url, { cache: "no-store", credentials: "same-origin", signal: signal }).then(function (r) {
      if (!r.ok) throw new Error("asset list " + r.status);
      return r.json();
    }).then(function (list) {
      if (!Array.isArray(list)) throw new Error("asset list is not a list");
      return list;
    });
  }

  /** `/assets/index-AbC123.js` → `/assets/index-AbC123.files.json` (config/precache.ts). */
  function listUrlFor(build) {
    return build.replace(/\.js$/, ".files.json");
  }

  /**
   * The stored record: `{ builds: { <key>: { files, seen } } }`. The shape
   * before 16/12/2026 was `{ current, previous }`; both are kept as builds
   * seen now, so nothing a tab still needs is dropped by the upgrade, and
   * they age out with everything else.
   */
  function readLists(cache, now) {
    return cache.match(LISTS).then(function (r) {
      return r ? r.json() : {};
    }).catch(function () {
      return {};
    }).then(function (stored) {
      if (stored && stored.builds && typeof stored.builds === "object") return stored;
      var builds = {};
      if (stored && Array.isArray(stored.current)) builds["legacy:current"] = { files: stored.current, seen: now };
      if (stored && Array.isArray(stored.previous)) builds["legacy:previous"] = { files: stored.previous, seen: now };
      return { builds: builds };
    });
  }

  /**
   * The lists this warm refreshes: the build the page runs (from its own
   * list, or what is stored for it when the server no longer has it, as
   * offline) and the server's newest. A page that names no build (a build
   * from before 16/12/2026) gets the newest only, as before.
   */
  function freshLists(build, stored, signal) {
    var asks = [
      fetchList("/asset-list.json", signal).then(function (files) {
        return { key: NEWEST, files: files };
      }, function () {
        var had = stored.builds[NEWEST];
        return had ? { key: NEWEST, files: had.files } : null;
      }),
    ];
    if (build && BUILD.test(build)) {
      asks.push(fetchList(listUrlFor(build), signal).then(function (files) {
        return { key: build, files: files };
      }, function () {
        var had = stored.builds[build];
        return had ? { key: build, files: had.files } : null;
      }));
    }
    return Promise.all(asks);
  }

  function warm(build, now) {
    var signal = halt.signal;
    if (signal.aborted) return Promise.resolve();
    return caches.open(CACHE).then(function (cache) {
      return readLists(cache, now).then(function (stored) {
        return freshLists(build, stored, signal).then(function (fresh) {
          // Stopped before the lists were in: nothing to add, and nothing to judge what to delete by.
          if (signal.aborted) return undefined;
          var builds = {};
          // What other tabs asked for within the week stays; older goes.
          Object.keys(stored.builds).forEach(function (key) {
            var b = stored.builds[key];
            if (b && Array.isArray(b.files) && now - Number(b.seen || 0) < KEEP_MS) builds[key] = b;
          });
          var warmNow = [];
          fresh.forEach(function (got) {
            if (!got) return;
            builds[got.key] = { files: got.files, seen: now };
            warmNow = warmNow.concat(got.files);
          });
          var keep = new Set();
          Object.keys(builds).forEach(function (key) {
            builds[key].files.forEach(function (u) { keep.add(u); });
          });
          return cache.keys().then(function (keys) {
            var have = new Set();
            var drop = [];
            keys.forEach(function (req) {
              var p = new URL(req.url).pathname;
              if (p === LISTS) return;
              if (keep.has(p)) have.add(p);
              else drop.push(cache.delete(req));
            });
            var todo = Array.from(new Set(warmNow)).filter(function (u) { return !have.has(u); });
            var i = 0;
            function step() {
              if (i >= todo.length || signal.aborted) return Promise.resolve();
              var chunk = todo.slice(i, i + BATCH);
              i += BATCH;
              return Promise.all(chunk.map(function (u) {
                return fetch(u, { credentials: "same-origin", signal: signal }).then(function (r) {
                  if (r.ok) return cache.put(u, r);
                  return undefined;
                }).catch(function () { return undefined; });
              })).then(step);
            }
            return Promise.all(drop).then(step).then(function () {
              return cache.put(LISTS, new Response(JSON.stringify({ builds: builds }), { headers: { "Content-Type": "application/json" } }));
            });
          });
        });
      });
    }).catch(function () {
      /* the next page load asks again */
    });
  }

  /** One warm at a time; a build asked for meanwhile is warmed right after. */
  function next() {
    if (running || !queued.length) return running;
    var build = queued.shift();
    running = warm(build, Date.now()).then(function () { running = null; return next(); }, function () { running = null; return next(); });
    return running;
  }

  self.addEventListener("message", function (event) {
    if (event.data && event.data.type === "PRAXIS_WARM_STOP") {
      queued = [];
      halt.abort();
      return;
    }
    if (!event.data || event.data.type !== "PRAXIS_WARM") return;
    if (halt.signal.aborted) halt = new AbortController();
    var build = typeof event.data.build === "string" ? event.data.build : null;
    if (queued.indexOf(build) < 0) queued.push(build);
    var done = next();
    if (event.waitUntil) event.waitUntil(done);
  });
})();
