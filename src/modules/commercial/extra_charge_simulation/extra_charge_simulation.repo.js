/** Extra charges (MOD-28): the saved simulations, the rate cards and what a file knows. All SQL lives here. */
"use strict";
const { insertOne, page, jsonbFields } = require("../../../shared/db/query-helpers");

/* ── Saved simulations ────────────────────────────────────────────────────── */

const JSONB = ["containers", "computed_charges", "rates_snapshot"];

const insertSim = (client, data) => insertOne(client, "extra_charge_simulation", jsonbFields(data, JSONB));

const SIM_COLS =
  "s.extra_charge_simulation_id, s.dossier_id, s.shipping_line, s.containers, s.ata, s.gate_out, s.empty_return, " +
  "s.free_days, s.computed_charges, s.rates_snapshot, s.total_ht, s.vat_total, s.total_amount, s.currency, " +
  "s.created_by, s.created_at, d.ref AS dossier_ref";

async function getSim(client, id) {
  const { rows } = await client.query(
    `SELECT ${SIM_COLS} FROM extra_charge_simulation s LEFT JOIN dossier d ON d.dossier_id = s.dossier_id
      WHERE s.extra_charge_simulation_id = $1`,
    [id],
  );
  return rows[0] || null;
}

async function listSims(client, q = {}) {
  const { limit, offset } = page(q);
  const params = [limit, offset];
  const wh = ["1=1"];
  if (q.dossier_id) {
    params.push(q.dossier_id);
    wh.push("s.dossier_id = $" + params.length);
  }
  const { rows } = await client.query(
    `SELECT ${SIM_COLS} FROM extra_charge_simulation s LEFT JOIN dossier d ON d.dossier_id = s.dossier_id
      WHERE ${wh.join(" AND ")} ORDER BY s.created_at DESC LIMIT $1 OFFSET $2`,
    params,
  );
  return rows;
}

/** `created_by` is not writable here: an edit does not change who made the row. */
async function updateSim(client, id, fields) {
  const data = jsonbFields(fields, JSONB);
  const keys = Object.keys(data).filter((k) => k !== "created_by");
  if (keys.length) {
    const sets = keys.map((k, i) => `${k} = $${i + 2}`);
    await client.query(
      `UPDATE extra_charge_simulation SET ${sets.join(", ")} WHERE extra_charge_simulation_id = $1`,
      [id, ...keys.map((k) => data[k])],
    );
  }
  return getSim(client, id);
}

/* ── Rate cards ───────────────────────────────────────────────────────────── */

const CARD_COLS =
  "t.extra_charge_tariff_id, t.scope, t.country, t.rate_provider_id, t.port_place_id, t.effective_from, t.body, " +
  "t.is_estimate, t.is_fallback, t.source_name, t.source_url, t.created_at";

/**
 * The version in force on a day: the last one to have started, and among several
 * of one day the last one saved. Before the first version, the first one: a file
 * from before the card is priced with the oldest figures there are.
 *
 * `started` goes with it: a card that only starts next month is nobody's rate yet,
 * whatever the day asked about.
 */
const started = (day) => `(t.effective_from <= ${day} OR t.effective_from <= CURRENT_DATE)`;
const inForce = (day) =>
  `(t.effective_from <= ${day}) DESC, ` +
  `CASE WHEN t.effective_from <= ${day} THEN t.effective_from END DESC NULLS LAST, ` +
  "t.effective_from ASC, t.created_at DESC";

/** A shipping line's card for one country, on a day, or null. */
async function lineCardOn(client, { id, country, on }) {
  const { rows } = await client.query(
    `SELECT ${CARD_COLS} FROM extra_charge_tariff t
      WHERE t.scope = 'LINE' AND t.rate_provider_id = $1 AND t.country = $2 AND ${started("$3::date")} ORDER BY ${inForce("$3::date")} LIMIT 1`,
    [id, country, on],
  );
  return rows[0] || null;
}

/** A port's card on a day, or null. */
async function portCardOn(client, { id, on }) {
  const { rows } = await client.query(
    `SELECT ${CARD_COLS} FROM extra_charge_tariff t
      WHERE t.scope = 'PORT' AND t.port_place_id = $1 AND ${started("$2::date")} ORDER BY ${inForce("$2::date")} LIMIT 1`,
    [id, on],
  );
  return rows[0] || null;
}

/** The card a country falls back on, in force that day, with whose it is. */
async function fallbackOn(client, { scope, country, on }) {
  const { rows } = await client.query(
    `SELECT ${CARD_COLS}, COALESCE(rp.name, gp.name) AS owner_name
       FROM extra_charge_tariff t
       LEFT JOIN rate_provider rp ON rp.rate_provider_id = t.rate_provider_id
       LEFT JOIN geo_place gp ON gp.geo_place_id = t.port_place_id
      WHERE t.scope = $1 AND t.country = $2 AND t.is_fallback AND ${started("$3::date")} ORDER BY ${inForce("$3::date")} LIMIT 1`,
    [scope, country, on],
  );
  return rows[0] || null;
}

/** Every card as it stands on a day: one row per line and country, and per port. */
async function cardsOn(client, on) {
  const { rows } = await client.query(
    `SELECT DISTINCT ON (t.scope, t.country, t.rate_provider_id, t.port_place_id) ${CARD_COLS}, u.full_name AS saved_by
       FROM extra_charge_tariff t LEFT JOIN app_user u ON u.user_id = t.created_by
      WHERE t.effective_from <= $1::date
      ORDER BY t.scope, t.country, t.rate_provider_id, t.port_place_id, ${inForce("$1::date")}`,
    [on],
  );
  return rows;
}

/** The next version of each card, entered and not started yet. */
async function cardsAfter(client, on) {
  const { rows } = await client.query(
    `SELECT DISTINCT ON (t.scope, t.country, t.rate_provider_id, t.port_place_id) ${CARD_COLS}
       FROM extra_charge_tariff t WHERE t.effective_from > $1::date
      ORDER BY t.scope, t.country, t.rate_provider_id, t.port_place_id, t.effective_from, t.created_at DESC`,
    [on],
  );
  return rows;
}

const insertCard = (client, data) => insertOne(client, "extra_charge_tariff", jsonbFields(data, ["body"]));

/** Where a container can be going, for one country of discharge or for all. */
async function zones(client, country) {
  const { rows } = await client.query(
    `SELECT port_country, zone_code, name, name_fr, sort_order, is_default, match_countries, match_regions, match_words
       FROM extra_charge_zone WHERE $1::text IS NULL OR port_country = $1 ORDER BY port_country, sort_order, zone_code`,
    [country || null],
  );
  return rows;
}

async function shippingLines(client) {
  const { rows } = await client.query(
    "SELECT rate_provider_id, name FROM rate_provider WHERE kind = 'SHIPPING_LINE' AND is_active ORDER BY sort_order, name",
  );
  return rows;
}

async function shippingLine(client, id) {
  const { rows } = await client.query(
    "SELECT rate_provider_id, name, kind FROM rate_provider WHERE rate_provider_id = $1",
    [id],
  );
  return rows[0] || null;
}

async function port(client, id) {
  const { rows } = await client.query("SELECT geo_place_id, name, country, kind FROM geo_place WHERE geo_place_id = $1", [id]);
  return rows[0] || null;
}

/** The ports to show with the rates: those with a card, and those the containers of a
 *  file arrive at, in a country there are rates for. */
async function portsInUse(client) {
  const { rows } = await client.query(
    `SELECT gp.geo_place_id, gp.name, gp.country FROM geo_place gp
      WHERE gp.geo_place_id IN (SELECT port_place_id FROM extra_charge_tariff WHERE scope = 'PORT')
         OR (gp.kind = 'SEAPORT' AND gp.country IN (SELECT country FROM extra_charge_tariff WHERE scope = 'PORT') AND gp.geo_place_id IN (
               SELECT d.pod_place_id FROM dossier d JOIN dossier_container_line l ON l.dossier_id = d.dossier_id))
      ORDER BY gp.name`,
  );
  return rows;
}

async function containerTypes(client, ids) {
  const { rows } = await client.query(
    "SELECT ref_id, code, name_en, name_fr, extra FROM dictionary_ref WHERE kind = 'CONTAINER_TYPE' AND ref_id = ANY($1::uuid[])",
    [ids],
  );
  return rows;
}

async function holidays(client) {
  const { rows } = await client.query("SELECT holiday_on, is_recurring FROM public_holiday WHERE is_active");
  return rows;
}

/* ── What an operations file already knows ────────────────────────────────── */

/** The line, the port, where it is going and when the ship came. */
async function fileFacts(client, dossierId) {
  const { rows } = await client.query(
    `SELECT d.dossier_id, d.ref, d.status, d.ata, d.eta, d.place_delivery, d.details_json,
            d.rate_provider_id, rp.name AS shipping_line, rp.kind AS provider_kind,
            d.pod_place_id, pod.name AS port_name, pod.country AS port_country, pod.kind AS port_kind,
            dest.country AS delivery_country, dest.region AS delivery_region,
            st.captures_containers, st.transport_mode, st.territory
       FROM dossier d
       LEFT JOIN rate_provider rp ON rp.rate_provider_id = d.rate_provider_id
       LEFT JOIN geo_place pod ON pod.geo_place_id = d.pod_place_id
       LEFT JOIN service_type st ON st.service_type_id = d.service_type_id
       LEFT JOIN LATERAL (
         SELECT gp.country, gp.region FROM geo_place gp
          WHERE lower(btrim(gp.name)) = lower(btrim(d.place_delivery)) ORDER BY (gp.kind = 'CITY') DESC LIMIT 1
       ) dest ON true
      WHERE d.dossier_id = $1`,
    [dossierId],
  );
  return rows[0] || null;
}

/** The container lines of a file, each with the boxes listed on it. */
async function fileContainers(client, dossierId) {
  const { rows } = await client.query(
    `SELECT l.dossier_container_line_id, l.qty, l.container_type_ref_id, ct.code, ct.name_en, ct.name_fr, ct.extra,
            COALESCE((SELECT jsonb_agg(jsonb_build_object(
                        'id', u.dossier_container_unit_id, 'container_no', u.container_no,
                        'discharged_on', u.discharged_on, 'out_of_port_on', u.out_of_port_on, 'returned_on', u.returned_on)
                      ORDER BY u.container_no NULLS LAST, u.created_at)
                        FROM dossier_container_unit u WHERE u.dossier_container_line_id = l.dossier_container_line_id), '[]'::jsonb) AS units
       FROM dossier_container_line l JOIN dictionary_ref ct ON ct.ref_id = l.container_type_ref_id
      WHERE l.dossier_id = $1 ORDER BY l.seq, l.created_at`,
    [dossierId],
  );
  return rows;
}

module.exports = {
  insertSim, getSim, listSims, updateSim,
  lineCardOn, portCardOn, fallbackOn, cardsOn, cardsAfter, insertCard, zones, shippingLines, shippingLine, port, portsInUse,
  containerTypes, holidays, fileFacts, fileContainers,
};
