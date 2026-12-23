/**
 * Street-map tiles for the attendance map (owner decision, 4 Dec 2026).
 *
 * ── WHY OUR OWN ROUTE AND NOT THE PROVIDER'S URL ───────────────────────────
 *
 * The map draws Geoapify's street tiles. Pointing the browser straight at
 * Geoapify would hand every signed-in user the deploy-wide key (it rides in the
 * query string), and the same key pays for clock-in place names and worksite
 * search on a 3,000-a-day free tier. So the browser asks THIS route, which
 * fetches the tile server-side and keeps a copy: a tile of the Douala yard is
 * paid for once, not once per viewer per visit.
 *
 * ── WHY A SIGNED URL AND NOT THE LOGIN ─────────────────────────────────────
 *
 * Tiles load as plain <img> elements, which cannot carry the Bearer token the
 * API uses. The map payload (`GET /attendance/map`, behind the login) hands
 * out a short-lived signature instead: `t=<expiry>.<hmac>`. It is bucketed to
 * the day, so every tile URL is stable for a day and the browser's own cache
 * works. A tile is public map imagery, so the signature only exists to stop
 * strangers spending the quota through us; it gates nothing private.
 *
 * Mounted BEFORE the global API limiter (server.js): one map view is twenty to
 * forty tiles and a zoom is twenty more, and those must not count against the
 * 600-a-minute budget the tenant's real requests share.
 */
"use strict";

const express = require("express");
const geoapify = require("../services/geoapify.service");
const { verify } = require("../services/map-tiles.service");

const router = express.Router();

/** Deepest zoom we serve. Street level; deeper tiles are upscaled by the map. */
const MAX_ZOOM = 19;
/** Tiles kept in memory. ~20 KB each, so about 30 MB at the ceiling. */
const CACHE_MAX = 1500;

/* A small LRU: a Map keeps insertion order, so re-inserting on a hit moves the
 * tile to the back and the oldest is always first. */
const cache = new Map();
function remember(key, value) {
  cache.delete(key);
  cache.set(key, value);
  while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
}

router.get("/map-tiles/:z/:x/:tile", async (req, res) => {
  const z = Number(req.params.z);
  const x = Number(req.params.x);
  const m = /^(\d+)(@2x)?\.png$/.exec(req.params.tile);
  const y = m ? Number(m[1]) : NaN;
  const retina = !!(m && m[2]);
  const span = 2 ** z;
  if (!Number.isInteger(z) || z < 0 || z > MAX_ZOOM || !Number.isInteger(x) || !Number.isInteger(y)
    || x < 0 || y < 0 || x >= span || y >= span) {
    return res.status(400).end();
  }
  if (!verify(req.query.t)) return res.status(403).end();

  const key = `${z}/${x}/${y}${retina ? "@2x" : ""}`;
  let tile = cache.get(key);
  if (tile) remember(key, tile);
  else {
    tile = await geoapify.fetchTile({ z, x, y, retina });
    // 424, not 502: we were reached and we answered; the map provider did not.
    // The host counts nginx's 502s as "the app did not answer"
    // (edge-watch.service.js), and one map is dozens of tiles, so a provider
    // hiccup would have been filed as an outage of ours. The map draws the same
    // blank square for either.
    if (!tile) return res.status(424).end();
    remember(key, tile);
  }
  res.set("Content-Type", tile.contentType);
  // A day in the browser and at the edge: the URL carries the day's signature.
  res.set("Cache-Control", "public, max-age=86400");
  return res.send(tile.body);
});

module.exports = router;
module.exports._cache = cache;
