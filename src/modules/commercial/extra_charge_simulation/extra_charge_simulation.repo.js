/** Extra charges (MOD-28): the saved simulations, the rate cards and what a file knows. All SQL lives here. */
"use strict";
const { insertOne, page, jsonbFields, TOTAL_COL, listed, sameList, focusFirst } = require("../../../shared/db/query-helpers");
const { sortable } = require("../../../shared/records/changed-at");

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

const ORDER = sortable("extra_charge_simulation", "s", { created_at: "s.created_at", gate_out: "s.gate_out" });

/** Worked out for a file, or before there was one: the two totals above the list. */
const MADE_FOR = { FILE: "s.dossier_id IS NOT NULL", NO_FILE: "s.dossier_id IS NULL" };
const FROM_SIMS = "extra_charge_simulation s LEFT JOIN dossier d ON d.dossier_id = s.dossier_id";

async function listSims(client, q = {}) {
  const { limit, offset } = page(q);
  const params = [];
  const wh = ["1=1"];
  if (q.dossier_id) {
    params.push(q.dossier_id);
    wh.push("s.dossier_id = $" + params.length);
  }
  if (q.q) {
    params.push(`%${q.q}%`);
    wh.push(`(s.shipping_line ILIKE $${params.length} OR d.ref ILIKE $${params.length})`);
  }
  // Counted before the pressed total narrows the rows, so the totals stay what they say.
  const { rows: [figures] } = await client.query(
    `SELECT COUNT(*)::int AS all, (COUNT(*) FILTER (WHERE ${MADE_FOR.FILE}))::int AS file, (COUNT(*) FILTER (WHERE ${MADE_FOR.NO_FILE}))::int AS no_file
       FROM ${FROM_SIMS} WHERE ${wh.join(" AND ")}`,
    params,
  );
  if (Object.hasOwn(MADE_FOR, String(q.made_for))) wh.push(MADE_FOR[q.made_for]);
  const first = focusFirst(q, params, "s.extra_charge_simulation_id");
  params.push(limit, offset);
  const { rows } = await client.query(
    `SELECT ${SIM_COLS}, ${ORDER.changed}, ${TOTAL_COL} FROM ${FROM_SIMS}
      WHERE ${wh.join(" AND ")} ORDER BY ${first}${ORDER.by(q, "s.created_at DESC")}, s.extra_charge_simulation_id LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );
  const found = listed(rows, { limit, offset });
  return sameList(found, found, figures);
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
 * whatever the day asked about. `today` is the company's own day, given by the
 * caller: the database's is UTC, an hour late in Douala. A caller that forgets it
 * is stopped: Postgres would take it as nothing, and miss the newest rates in silence.
 */
const given = (today) => {
  if (!today) throw new TypeError("A rate card is read with the company's own day (`today`).");
  return today;
};
const started = (day, today) => `(t.effective_from <= ${day} OR t.effective_from <= ${today})`;
const inForce = (day) =>
  `(t.effective_from <= ${day}) DESC, ` +
  `CASE WHEN t.effective_from <= ${day} THEN t.effective_from END DESC NULLS LAST, ` +
  "t.effective_from ASC, t.created_at DESC";

/** A shipping line's card for one country, on a day, or null. */
async function lineCardOn(client, { id, country, on, today }) {
  const { rows } = await client.query(
    `SELECT ${CARD_COLS} FROM extra_charge_tariff t
      WHERE t.scope = 'LINE' AND t.rate_provider_id = $1 AND t.country = $2 AND ${started("$3::date", "$4::date")} ORDER BY ${inForce("$3::date")} LIMIT 1`,
    [id, country, on, given(today)],
  );
  return rows[0] || null;
}

/** A port's card on a day, or null. */
async function portCardOn(client, { id, on, today }) {
  const { rows } = await client.query(
    `SELECT ${CARD_COLS} FROM extra_charge_tariff t
      WHERE t.scope = 'PORT' AND t.port_place_id = $1 AND ${started("$2::date", "$3::date")} ORDER BY ${inForce("$2::date")} LIMIT 1`,
    [id, on, given(today)],
  );
  return rows[0] || null;
}

/** The card a country falls back on, in force that day, with whose it is. */
async function fallbackOn(client, { scope, country, on, today }) {
  const { rows } = await client.query(
    `SELECT ${CARD_COLS}, COALESCE(rp.name, gp.name) AS owner_name
       FROM extra_charge_tariff t
       LEFT JOIN rate_provider rp ON rp.rate_provider_id = t.rate_provider_id
       LEFT JOIN geo_place gp ON gp.geo_place_id = t.port_place_id
      WHERE t.scope = $1 AND t.country = $2 AND t.is_fallback AND ${started("$3::date", "$4::date")} ORDER BY ${inForce("$3::date")} LIMIT 1`,
    [scope, country, on, given(today)],
  );
  return rows[0] || null;
}

/** Every card as it stands on a day: one row per line and country, and per port. */
async function cardsOn(client, on) {
  const { rows } = await client.query(
    `SELECT DISTINCT ON (t.scope, t.country, t.rate_provider_id, t.port_place_id) ${CARD_COLS}, u.full_name AS saved_by
       FROM extra_charge_tariff t LEFT JOIN person_seen u ON u.user_id = t.created_by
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

/** The line, the port, where it is going and when the ship came. `stage_left_on` is the day
 *  somebody typed on the stage of the empty container (15922): one day for the whole file. */
async function fileFacts(client, dossierId) {
  const { rows } = await client.query(
    `SELECT d.dossier_id, d.ref, d.status, d.ata, d.eta, d.place_delivery, d.details_json,
            d.rate_provider_id, rp.name AS shipping_line, rp.kind AS provider_kind,
            d.pod_place_id, pod.name AS port_name, pod.country AS port_country, pod.kind AS port_kind,
            dest.country AS delivery_country, dest.region AS delivery_region,
            st.captures_containers, st.transport_mode, st.territory,
            (SELECT max(mi.free_from) FROM milestone_instance mi WHERE mi.dossier_id = d.dossier_id) AS stage_left_on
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

/** One save at a time on one file. */
const lockFile = (client, dossierId) => client.query("SELECT 1 FROM dossier WHERE dossier_id = $1 FOR UPDATE", [dossierId]);

/** What somebody saved for the file's extra charges (15871, its discount 16641), or null. */
async function filePlan(client, dossierId) {
  const { rows } = await client.query("SELECT zone_code, leave_on, return_days, discount_percent FROM dossier_extra_charge WHERE dossier_id = $1", [dossierId]);
  return rows[0] || null;
}

async function saveFilePlan(client, dossierId, { zone_code: zone, leave_on: leaveOn, return_days: returnDays, discount_percent: discount, updated_by: by }) {
  await client.query(
    `INSERT INTO dossier_extra_charge (dossier_id, zone_code, leave_on, return_days, discount_percent, updated_by)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (dossier_id) DO UPDATE
       SET zone_code = EXCLUDED.zone_code, leave_on = EXCLUDED.leave_on, return_days = EXCLUDED.return_days,
           discount_percent = EXCLUDED.discount_percent, updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [dossierId, zone, leaveOn, returnDays, discount, by],
  );
}

/** Which of these fields the file's own form asks for. */
async function fieldsOnForm(client, dossierId, keys) {
  const { rows } = await client.query(
    `SELECT f.key FROM dossier d
       JOIN service_type_field_set s ON s.service_type_id = d.service_type_id
        AND (s.service_type_field_set_id = d.service_type_field_set_id OR (d.service_type_field_set_id IS NULL AND s.is_active))
       JOIN service_type_field f ON f.service_type_field_set_id = s.service_type_field_set_id
      WHERE d.dossier_id = $1 AND f.key = ANY($2::text[]) AND f.is_active`,
    [dossierId, keys],
  );
  return rows.map((r) => r.key);
}

/**
 * The container lines of a file: the boxes listed on each, and how many of the
 * others a delivery note has taken out of the port, by day (15871).
 */
async function fileContainers(client, dossierId) {
  const { rows } = await client.query(
    `SELECT l.dossier_container_line_id, l.qty, l.container_type_ref_id, ct.code, ct.name_en, ct.name_fr, ct.extra,
            COALESCE((SELECT jsonb_agg(jsonb_build_object(
                        'id', u.dossier_container_unit_id, 'container_no', u.container_no,
                        'discharged_on', u.discharged_on, 'out_of_port_on', u.out_of_port_on, 'returned_on', u.returned_on)
                      ORDER BY u.container_no NULLS LAST, u.created_at)
                        FROM dossier_container_unit u WHERE u.dossier_container_line_id = l.dossier_container_line_id), '[]'::jsonb) AS units,
            COALESCE((SELECT jsonb_agg(jsonb_build_object('qty', g.qty, 'left_port_on', g.left_port_on) ORDER BY g.left_port_on)
                        FROM (SELECT c.left_port_on, sum(c.qty)::int AS qty
                                FROM delivery_note_container c JOIN delivery_note n ON n.delivery_note_id = c.delivery_note_id
                               WHERE c.dossier_container_line_id = l.dossier_container_line_id
                                 AND n.status IN ('ISSUED', 'DELIVERED') AND c.left_port_on IS NOT NULL
                               GROUP BY c.left_port_on) g), '[]'::jsonb) AS taken_out
       FROM dossier_container_line l JOIN dictionary_ref ct ON ct.ref_id = l.container_type_ref_id
      WHERE l.dossier_id = $1 ORDER BY l.seq, l.created_at`,
    [dossierId],
  );
  return rows;
}

/** The Financial Dictionary charge of each extra charge, while it is still offered (15872). */
async function chargeItems(client) {
  const { rows } = await client.query(
    `SELECT i.charge_code, di.dictionary_item_id, di.label_en, di.label_fr
       FROM extra_charge_item i JOIN dictionary_item di ON di.dictionary_item_id = i.dictionary_item_id
      WHERE di.is_active AND di.direction = 'DISBURSEMENT'`,
  );
  return rows;
}

/** Whose file it is: the client it is for and the company that handles it. */
async function fileParty(client, dossierId) {
  const { rows } = await client.query(
    `SELECT d.ref, d.client_id, d.entity_id, d.title, c.name AS client_name
       FROM dossier d LEFT JOIN client_master c ON c.client_id = d.client_id WHERE d.dossier_id = $1`,
    [dossierId],
  );
  return rows[0] || null;
}
const fileEntity = async (client, dossierId) => ((await fileParty(client, dossierId)) || {}).entity_id || null;

/* ── The morning warnings (15873) ─────────────────────────────────────────── */

/** Every open file with containers: its service, who is in charge, and what people were last told. */
async function openFiles(client) {
  const { rows } = await client.query(
    `SELECT d.dossier_id, d.ref, COALESCE(c.name, c.legal_name) AS client_name,
            st.captures_containers, st.transport_mode, st.territory,
            d.owner_ops_id, u.status = 'ACTIVE' AS in_charge_active,
            COALESCE(NULLIF(e.full_name, ''), NULLIF(u.full_name, ''), u.email::text) AS in_charge_name,
            x.told_step
       FROM dossier_visible d
       JOIN service_type st ON st.service_type_id = d.service_type_id AND st.captures_containers
       LEFT JOIN client_master c ON c.client_id = d.client_id
       LEFT JOIN person_seen u ON u.user_id = d.owner_ops_id
       LEFT JOIN staff_seen e ON e.employee_id = u.employee_id
       LEFT JOIN dossier_extra_charge x ON x.dossier_id = d.dossier_id
      WHERE d.status NOT IN ('COMPLETED', 'CANCELLED')
        AND EXISTS (SELECT 1 FROM dossier_container_line l WHERE l.dossier_id = d.dossier_id)
      ORDER BY d.ref`,
  );
  return rows;
}

/** What people now know about a file: SOON, PAID, or null when it is neither. */
const markTold = (client, dossierId, step) =>
  client.query(
    `INSERT INTO dossier_extra_charge (dossier_id, told_step, told_at) VALUES ($1, $2, now())
     ON CONFLICT (dossier_id) DO UPDATE SET told_step = EXCLUDED.told_step, told_at = EXCLUDED.told_at`,
    [dossierId, step],
  );

module.exports = {
  chargeItems, fileParty, fileEntity,
  insertSim, getSim, listSims, updateSim,
  lineCardOn, portCardOn, fallbackOn, cardsOn, cardsAfter, insertCard, zones, shippingLines, shippingLine, port, portsInUse,
  containerTypes, holidays, fileFacts, fileContainers, lockFile, filePlan, saveFilePlan, fieldsOnForm, openFiles, markTold,
};
