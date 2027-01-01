"use strict";

/**
 * Place search for a stranger typing a route into the quote wizard.
 *
 * ── WHY THIS IS NOT `geo_place.search` WITH THE PERMISSION REMOVED ─────────
 *
 * That function returns the tenant's own `geo_place` CATALOGUE first and only
 * asks the provider when the catalogue has no exact match — which is exactly
 * right for an operator and a data leak here. The catalogue is where the desk
 * saves the places it works with: customer doors, a consignee's yard, the
 * warehouse of a named client. `geo_place.createManual` exists so they can add
 * precisely those. Exposing that search to the internet would let anyone type
 * three letters and enumerate a forwarder's client addresses, one prefix at a
 * time, at whatever the rate limit allows.
 *
 * So this asks the PROVIDER and nothing else. Geoapify's answers are public
 * geography; the tenant's catalogue never appears in a response, and no row is
 * read from the tenant database on this path at all.
 *
 * ── WHY THE STATUS IS COLLAPSED ────────────────────────────────────────────
 *
 * `geo_place.PROVIDER_MESSAGES` distinguishes NO_KEY / UNAUTHORISED /
 * RATE_LIMITED / TIMEOUT / PROVIDER_ERROR because an operator can act on the
 * first two — "add a Geoapify key in the Platform Console", "the provider
 * rejected our key". A visitor can act on none of them, and each of those
 * sentences reports the state of our configuration to the internet. To a
 * stranger they are one fact: search is not available right now, type the place
 * instead. That is what goes out.
 *
 * No message travels with it either. The site is bilingual and the browser owns
 * its own copy, so a sentence composed here would be English on a French page.
 */

const geoapify = require("../../../services/geoapify.service");
const geoRepo = require("../geo_place/geo_place.repo");
const { doorPlace } = require("@praxis/shared");
const { logger } = require("../../../config/logger");

/** Visitors get three tokens; the browser turns them into sentences. */
const PUBLIC_STATUS = {
  OK: "OK",
  QUERY_TOO_SHORT: "TOO_SHORT",
};

/**
 * Douala. The bias that makes "port" mean the one this tenant works through.
 *
 * Not a filter — a prospect shipping from Shanghai must still find Shanghai —
 * only a tie-breaker on ranking, which is what `proximity:` does. The value
 * matches DEFAULT_BIAS in geo_place.service so the picker a visitor uses and
 * the picker the desk uses rank the same places the same way.
 */
const DEFAULT_BIAS = "9.7,4.05";

/** What a visitor is allowed to learn about a candidate. */
function publicCandidate(c) {
  return {
    provider_place_id: c.provider_place_id,
    name: c.name,
    formatted: c.formatted,
    country: c.country,
    latitude: c.latitude,
    longitude: c.longitude,
    kind: c.kind,
  };
}

/**
 * @param {string} q     what the visitor has typed so far
 * @param {string|null} country  optional ISO-3166 alpha-2 narrowing
 * @returns {Promise<{status: "OK"|"TOO_SHORT"|"UNAVAILABLE", results: object[]}>}
 */
async function search(q, { country = null, limit = 6 } = {}) {
  const found = await geoapify.searchPlaces(q, {
    limit,
    bias: DEFAULT_BIAS,
    countryCodes: country ? [country] : null,
  });

  const status = PUBLIC_STATUS[found.status];
  if (!status) {
    // Everything else — no key, bad key, quota gone, timeout, upstream 500.
    // The real status is logged because somebody has to be able to tell a
    // misconfiguration from an outage; it is not returned, because the person
    // who can fix either is not the one reading the page.
    logger.warn(
      { providerStatus: found.status },
      "[geo_place_public] place search unavailable",
    );
    return { status: "UNAVAILABLE", results: [] };
  }

  // An address field asks for a door. A port or an airport has a field of its own.
  return { status, results: found.results.filter((c) => !doorPlace.isPort(c)).map(publicCandidate) };
}

/**
 * A port or an airport in one line, as a visitor's request keeps it (E2E-56):
 * "Shanghai Pudong Airport (PVG)", with the city only where the name does not
 * say it. The places held before the library (15741) carry the line ready made
 * ("PVG · Shanghai Pudong Airport"); the others are read from their columns.
 */
function publicLine(r) {
  const held = String(r.formatted || "").match(/^([A-Z]{3}) · (.+)$/);
  if (held) return `${held[2]} (${held[1]})`;
  if (r.kind !== "AIRPORT" || !r.iata) return r.formatted || r.name;
  const name = /\bairport\b/i.test(r.name) ? r.name : `${r.name} Airport`;
  const city = r.city && !geoRepo.normalise(r.name).includes(geoRepo.normalise(r.city)) ? `, ${r.city}` : "";
  return `${name}${city} (${r.iata})`;
}

/** What a port or airport field shows: name, code, city, country. Nothing about how the desk came to hold the row. */
function publicPort(r) {
  return {
    geo_place_id: r.geo_place_id,
    provider_place_id: null,
    name: r.name,
    official_name: r.official_name || null,
    city: r.city || null,
    country: r.country || null,
    kind: r.kind || null,
    unlocode: r.unlocode || null,
    iata: r.iata || null,
    icao: r.icao || null,
    other_names: (r.other_names || []).slice(0, 6),
    traffic_rank: Number(r.traffic_rank) || 0,
  };
}

/**
 * The port and airport library, for a port or airport field (E2E-19, PRT-02):
 * confirmed rows of that kind only, found by any name or code, best first.
 * Each carries its `geo_place_id`, which is what the form sends back.
 *
 * NEVER THE PROVIDER. A port field that finds nothing says so; it does not
 * offer a street called "Port" from the map search.
 */
async function searchCatalogue(client, q, { kind, country = null, limit = 6 } = {}) {
  const term = String(q || "").trim();
  if (term.length < 2) return { status: "TOO_SHORT", results: [] };
  const rows = await geoRepo.search(client, { q: term, kinds: [kind], country, limit, confirmedOnly: true });
  return { status: "OK", results: rows.map((r) => ({ ...publicPort(r), formatted: publicLine(r), latitude: Number(r.latitude), longitude: Number(r.longitude) })) };
}

/** The busiest of a kind, so the field answers at once on a slow connection (geo_place.repo.busiest). */
async function starter(client, { kind }) {
  const rows = await geoRepo.busiest(client, { kinds: [kind] });
  return rows.map(publicPort);
}

module.exports = { search, searchCatalogue, starter, publicCandidate, DEFAULT_BIAS };
