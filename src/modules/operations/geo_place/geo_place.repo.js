/**
 * geo_place repository — coordinates for the places dossiers route through
 * (migration 0478). SQL lives here only, per doc/CONVENTIONS.md.
 */
"use strict";

const { placeSearch } = require("@praxis/shared");

/**
 * Normalise a free-text place into the cache key.
 *
 * dossier.pol/pod are typed by hand, so the same port arrives as "N'Djamena",
 * "Ndjamena", "NDJAMENA " and "n'djamena". Fold accents, drop apostrophes and
 * punctuation, collapse whitespace, lowercase — so all four hit one row.
 *
 * Deliberately NOT stripping qualifiers like "port of" or "airport": "Paris CDG"
 * and "Paris" are different points and must not collapse together.
 */
function normalise(place) {
  return String(place || "")
    .normalize("NFD")
    // Escapes, not literal combining marks — this repo has a documented history
    // of the Windows mount mangling non-ASCII in freshly written files.
    .replace(/[̀-ͯ]/g, "") // strip diacritics: Yaoundé → Yaounde
    .replace(/['‘’`]/g, "") // N'Djamena / N’Djamena → NDjamena
    .replace(/[^a-zA-Z0-9]+/g, " ")
    .trim()
    .toLowerCase();
}

/**
 * Every column the picker, the map and the verification gate read.
 *
 * Named rather than `SELECT *` because this list IS the response contract — the
 * client's `GeoPlace` type is checked against it by check-response-contract.js,
 * and a `*` makes every future column an accidental part of the API.
 */
const COLUMNS =
  "geo_place_id, query_key, name, country, region, kind, unlocode, formatted, " +
  "latitude, longitude, source, provenance, confidence, is_reference_point, " +
  "is_active, verified_at, resolved_at, official_name, city, iata, icao, other_names, traffic_rank";

/** Freight-first kind ordering, shared by both branches of `search` so a filtered
 *  browse and a search agree about what a "place" usually is on this product. */
const KIND_ORDER =
  "CASE kind WHEN 'SEAPORT' THEN 0 WHEN 'AIRPORT' THEN 1 WHEN 'TERMINAL' THEN 2 " +
  "WHEN 'RAIL_TERMINAL' THEN 3 WHEN 'INLAND' THEN 4 WHEN 'BORDER_POST' THEN 5 " +
  "WHEN 'WAREHOUSE' THEN 6 WHEN 'CITY' THEN 7 WHEN 'ADDRESS' THEN 8 ELSE 9 END";

/**
 * Look up many places at once — one query per render, not one per lane.
 *
 * Does NOT filter on `is_active`: this is the resolution path, and a dossier
 * pointing at a terminal that has since closed must still plot. `search` is the
 * one that hides inactive rows, because that is the path that OFFERS a place.
 */
async function findByKeys(client, keys) {
  if (!Array.isArray(keys) || !keys.length) return [];
  const { rows } = await client.query(
    // geo_place_id is selected because callers don't only want coordinates —
    // the dossier save path stores the id on pol_place_id / pod_place_id.
    `SELECT ${COLUMNS} FROM geo_place WHERE query_key = ANY($1::text[])`,
    [keys],
  );
  return rows;
}

/** Resolve places by primary key — the itinerary and dossier read paths, which
 *  hold ids rather than text. One query for a whole itinerary, not one per leg. */
async function findByIds(client, ids) {
  if (!Array.isArray(ids) || !ids.length) return [];
  const { rows } = await client.query(
    `SELECT ${COLUMNS} FROM geo_place WHERE geo_place_id = ANY($1::uuid[])`,
    [ids],
  );
  return rows;
}

/**
 * Write a resolved coordinate back to the cache.
 *
 * ON CONFLICT DO NOTHING, not DO UPDATE: a row may have been hand-corrected
 * (source='MANUAL') after a bad geocode, and a later lookup must not silently
 * overwrite that correction with the provider's answer again.
 */
async function upsert(client, {
  queryKey, name, country, kind, latitude, longitude, source, formatted,
  unlocode = null, region = null, providerPlaceId = null, confidence = null,
  isReferencePoint = false, verified = false, provenance = null,
}) {
  const { rows } = await client.query(
    "INSERT INTO geo_place (query_key, name, country, kind, latitude, longitude, source, formatted, " +
      "unlocode, region, provider_place_id, confidence, is_reference_point, verified_at, provenance) " +
      "VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) " +
      "ON CONFLICT (query_key) DO NOTHING RETURNING *",
    [
      queryKey, name, country || null, kind || "OTHER", latitude, longitude,
      source || "GEOAPIFY", formatted || null,
      unlocode || null, region || null, providerPlaceId || null,
      confidence === null || confidence === undefined ? null : confidence,
      !!isReferencePoint,
      // A human confirmed this one → stamp it. A background geocode did not →
      // leave it NULL, which is what puts it in the location-needed queue.
      verified ? new Date().toISOString() : null,
      provenance || null,
    ],
  );
  return rows[0] || null;
}

/** Somebody has now looked at a place that only the geocoder had found. */
async function verify(client, id, provenance) {
  const { rows } = await client.query(
    `UPDATE geo_place SET verified_at = now(), provenance = $2
      WHERE geo_place_id = $1 AND verified_at IS NULL RETURNING ${COLUMNS}`,
    [id, provenance],
  );
  return rows[0] || null;
}

/** Move the pin of a place somebody put on the map by hand. */
async function movePin(client, id, { latitude, longitude, formatted = null, provenance }) {
  const { rows } = await client.query(
    `UPDATE geo_place SET latitude = $2, longitude = $3, formatted = COALESCE($4, formatted), provenance = $5, resolved_at = now()
      WHERE geo_place_id = $1 AND source = 'MANUAL' RETURNING ${COLUMNS}`,
    [id, latitude, longitude, formatted, provenance],
  );
  return rows[0] || null;
}

/** How many rows the database hands the ranking. The busiest come first, so a
 *  two-letter question still sees every port anybody means by it. */
const CANDIDATES = 300;

/**
 * Ranked, cache-first place search: what every port, airport and place field
 * types against, in the staff app, the website and the portal (PRT-02).
 *
 * TWO HALVES. The database finds the rows that could answer, by `search_text`
 * (15740: every name and code of the place, folded), and `placeSearch.rank`
 * (packages/shared/rules/place-search.js) puts them in order. The order is a
 * fixed ladder, exact code, exact name, starts with, other name, close
 * spelling, with the busier port first inside a step; the browser ranks its own
 * short list with the same function, so the two never disagree.
 *
 * CLOSE SPELLING IS A SECOND QUESTION, asked only when the first found nothing:
 * "roterdam" is worth a trigram scan, "rotterdam" is not. The same second
 * question brings the places that hold most of the words ("port tampa bay").
 *
 * INACTIVE ROWS ARE EXCLUDED. A retired terminal must stop being offered while
 * still resolving for the files that already point at it (findByKeys/findByIds
 * do not filter, and that is the difference between them and this).
 *
 * `confirmedOnly` narrows the offer to places a human or the library confirmed
 * at the exact spot. The operator picker does not set it (an unverified row is
 * exactly what it offers to upgrade); the website and the portal do.
 *
 * Every LIKE pattern is built from folded text, which holds nothing outside
 * [a-z0-9 ], so `%` and `_` cannot reach a pattern. Values are bound, never
 * interpolated.
 */
async function search(client, { q = null, country = null, kinds = null, limit = 20, includeInactive = false, confirmedOnly = false } = {}) {
  const typed = placeSearch.readQuery(q);

  const ask = async (matching, order, beside = null) => {
    const params = [];
    const add = (v) => { params.push(v); return "$" + params.length; };
    const extra = beside ? ", " + beside(add) : "";
    const where = [];
    if (!includeInactive) where.push("is_active");
    if (confirmedOnly) where.push("verified_at IS NOT NULL AND NOT is_reference_point");
    if (country) where.push("country = " + add(String(country).toUpperCase().slice(0, 2)));
    if (Array.isArray(kinds) && kinds.length) where.push("kind = ANY(" + add(kinds) + "::text[])");
    if (matching) where.push(matching(add));
    const by = order(add);
    const { rows } = await client.query(
      `SELECT ${COLUMNS} FROM geo_place${extra}${where.length ? " WHERE " + where.join(" AND ") : ""} ` +
        `ORDER BY ${by} LIMIT ${add(matching ? CANDIDATES : limit)}`,
      params,
    );
    return rows;
  };

  // Nothing typed: the busiest of what the field takes.
  if (!typed.whole) {
    return ask(null, () => `(verified_at IS NOT NULL) DESC, traffic_rank DESC NULLS LAST, ${KIND_ORDER}, name, geo_place_id`);
  }

  // Every word of the question somewhere in the place's names, or in its country's.
  const word = (add, w) => {
    const begins = placeSearch.spellings(w).map((x) => (x.length > 3 ? `%${x}%` : `% ${x}%`));
    const lands = placeSearch.countryCodes(w);
    return `(search_text LIKE ANY(${add(begins)}::text[])${lands.length ? ` OR country = ANY(${add(lands)}::text[])` : ""})`;
  };
  const strict = await ask(
    (add) => {
      const code = add(typed.tight.toUpperCase());
      const parts = [`unlocode = ${code}`, `iata = ${code}`, `icao = ${code}`, "(" + typed.core.map((w) => word(add, w)).join(" AND ") + ")"];
      // "portgentil", "le havre" and "lehavre": one word or two.
      if (typed.tight.length > 4) parts.push(`replace(search_text, ' ', '') LIKE ${add("%" + typed.tight + "%")}`);
      return "(" + parts.join(" OR ") + ")";
    },
    (add) =>
      `(COALESCE(unlocode, '') = ${add(typed.tight.toUpperCase())} OR COALESCE(iata, '') = ${add(typed.tight.toUpperCase())}) DESC, ` +
      `(search_text LIKE ${add(" " + typed.whole + "%")}) DESC, traffic_rank DESC NULLS LAST, geo_place_id`,
  );
  const found = placeSearch.rank(q, strict, { limit });
  if (found.length || typed.tight.length < 4) return found;

  // Each word's likeness once a row, not once a clause: OFFSET 0 keeps the
  // planner from copying the call into WHERE and ORDER BY. A short word holds
  // few trigrams, so one slip costs it more ("yrok" for York scores 0.2).
  const slipped = [...new Set(typed.core.length > 1 ? [...typed.core, typed.tight] : typed.core)].filter((w) => w.length > 3);
  if (!slipped.length) return [];
  const like = (w) => `n.s${slipped.indexOf(w)}`;
  const close = await ask(
    (add) => {
      const all = typed.core.map((w) => {
        if (w.length < 4) return word(add, w);
        const lands = placeSearch.countryCodes(w, { close: true });
        return `(${like(w)} > ${w.length < 6 ? 0.18 : 0.28}${lands.length ? ` OR country = ANY(${add(lands)}::text[])` : ""})`;
      });
      const parts = [all.join(" AND ")];
      if (typed.core.length > 1) {
        parts.push(`${like(typed.tight)} > 0.4`);
        const telling = typed.core.filter((w) => w.length > 3 && !placeSearch.VAGUE.has(w));
        if (telling.length) parts.push(`search_text LIKE ANY(${add(telling.map((w) => `% ${w} %`))}::text[])`);
      }
      return `((${parts.join(") OR (")}))`;
    },
    () => `(${slipped.map(like).join(" + ")}) DESC, traffic_rank DESC NULLS LAST, geo_place_id`,
    (add) => `LATERAL (SELECT ${slipped.map((w, i) => `word_similarity(${add(w)}, search_text) AS s${i}`).join(", ")} OFFSET 0) n`,
  );
  return placeSearch.rank(q, close, { limit });
}

/**
 * The busiest places of a kind, for a field to hold before anything is typed:
 * the answer to "rott" is then already in the browser when the connection is a
 * slow 3G one. Names and codes only, and never an unconfirmed row.
 */
async function busiest(client, { kinds, limit = 200 }) {
  const { rows } = await client.query(
    "SELECT geo_place_id, name, official_name, city, country, kind, unlocode, iata, icao, traffic_rank, " +
      "other_names[1:6] AS other_names FROM geo_place " +
      "WHERE is_active AND verified_at IS NOT NULL AND NOT is_reference_point AND kind = ANY($1::text[]) " +
      "ORDER BY traffic_rank DESC NULLS LAST, name, geo_place_id LIMIT $2",
    [kinds, limit],
  );
  return rows;
}

/**
 * The plain list behind `GET /geo-places` and the assistant's "what places do we
 * have": A to Z, or the ranked search when something was asked for. A retired
 * place is listed here, which is the difference from `search`.
 */
async function list(client, { q = null, limit = 200 } = {}) {
  if (q) return search(client, { q, limit, includeInactive: true });
  const { rows } = await client.query(`SELECT ${COLUMNS} FROM geo_place ORDER BY name LIMIT $1`, [limit]);
  return rows;
}

module.exports = { normalise, findByKeys, findByIds, upsert, verify, movePin, search, busiest, list, COLUMNS };
