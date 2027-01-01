/**
 * What the database says of a record itself, through what the company wall lets
 * its reader see: the record's own row by the rule of its table, its history from
 * `ledger_seen`, a person's name from `person_seen`, which gives the company in
 * place of a colleague of the other side.
 */
"use strict";

const { KINDS } = require("../../shared/records/kinds");
const { ALSO_CALLED } = require("../../shared/records/change");
const { identityPrefix } = require("../../shared/db/identity-schema");
const DECISIONS = require("./record_details.decisions");

/**
 * Where a table keeps who entered the record. For one the trail did not see
 * arrive: an import, or something older than the trail.
 */
const ENTERED_BY = Object.freeze({
  treasury_account: "created_by",
  quote_request: "created_by_user_id",
  extra_charge_simulation: "created_by",
  transit_order: "created_by",
  delivery_note: "created_by",
  dossier_reconciliation: "created_by",
  deposit_invoice: "created_by",
  journal_entry: "created_by",
  debt_engagement: "created_by",
  treasury_transfer: "created_by",
  salary_advance: "created_by",
  salary_advance_request: "created_by",
});

/** Every name the trail gives this record: `invoice:<id>`, `final_invoice:<id>`, `credit_note:<id>`. */
const namesOf = (kind, id) =>
  [kind, ...Object.keys(ALSO_CALLED).filter((other) => ALSO_CALLED[other] === kind)].map((name) => `${name}:${id}`);

/**
 * Whose names, and whose history: people are of the LIVE side in both, and a
 * record TEST only shows a copy of has its history there too (records/kinds.js).
 */
async function placesOf(client, kind) {
  const live = await identityPrefix(client);
  return { people: `${live}person_seen`, sides: live && KINDS[kind].fromLive ? ["", live] : [""] };
}

/** The record as this reader's connection answers it. Hidden from them, it is no row. */
async function record(client, { kind, id }) {
  const { table, pk, undated } = KINDS[kind];
  const rule = DECISIONS[kind];
  const { rows } = await client.query(
    `SELECT ${undated ? "NULL::timestamptz" : "created_at"} AS created_at,
            ${ENTERED_BY[kind] || "NULL::uuid"} AS entered_by,
            ${rule ? `COALESCE(${rule.stands}, false)` : "false"} AS decided
       FROM ${table} WHERE ${pk} = $1`,
    [id],
  );
  return rows[0] || null;
}

const ledger = (sides, where) => sides
  .map((side) => `SELECT ledger_id, actor_user_id, actor_name_snapshot, created_at FROM ${side}ledger_seen WHERE ${where}`)
  .join(" UNION ALL ");

/** A line of the history with no person on it: the app did it by itself (owner, 31/12/2026). */
const BY_ITSELF = "(l.actor_user_id IS NULL AND l.actor_name_snapshot IS NULL) AS system";

/**
 * Who entered it, `{ by, system }`: the first line of its history, when that
 * line was written as the record was. One written later is somebody else's work,
 * on a record the trail did not see arrive, and then its table may know.
 */
async function enteredBy(client, { kind, id, at, author, places }) {
  const { rows } = await client.query(
    `SELECT COALESCE(l.actor_name_snapshot, u.full_name) AS by, ${BY_ITSELF}
       FROM (${ledger(places.sides, "entity_ref = ANY($1::text[]) AND created_at BETWEEN $2::timestamptz - interval '1 minute' AND $2::timestamptz + interval '1 minute'")}) l
       LEFT JOIN ${places.people} u ON u.user_id = l.actor_user_id
      ORDER BY l.created_at, l.ledger_id LIMIT 1`,
    [namesOf(kind, id), at],
  );
  const system = Boolean(rows[0] && rows[0].system);
  if (rows[0] && rows[0].by) return { by: rows[0].by, system: false };
  if (!author) return { by: null, system };
  const { rows: [person] } = await client.query(`SELECT full_name FROM ${places.people} WHERE user_id = $1`, [author]);
  return person ? { by: person.full_name, system: false } : { by: null, system };
}

/** The last change a person made to it: `{ at, by, outside }`, or null when there is none kept. */
async function lastChange(client, { kind, id, places }) {
  const { rows } = await client.query(
    `SELECT c.changed_at AS at, u.full_name AS by, c.changed_by IS NULL AS outside
       FROM (${places.sides.map((side) => `SELECT changed_at, changed_by FROM ${side}record_change WHERE entity_ref = $1`).join(" UNION ALL ")}) c
       LEFT JOIN ${places.people} u ON u.user_id = c.changed_by
      ORDER BY c.changed_at DESC LIMIT 1`,
    [`${kind}:${id}`],
  );
  return rows[0] || null;
}

/** Who approved or posted it last: `{ says, at, by, system }`, or null when the trail has no such line. */
async function decision(client, { kind, id, places }) {
  const { says, acts, to } = DECISIONS[kind];
  const { rows } = await client.query(
    `SELECT l.created_at AS at, COALESCE(l.actor_name_snapshot, u.full_name) AS by, ${BY_ITSELF}
       FROM (${ledger(places.sides, "entity_ref = ANY($1::text[]) AND action = ANY($2::text[]) AND ($3::text IS NULL OR after_json ->> 'status' = $3)")}) l
       LEFT JOIN ${places.people} u ON u.user_id = l.actor_user_id
      ORDER BY l.created_at DESC, l.ledger_id DESC LIMIT 1`,
    [namesOf(kind, id), acts, to],
  );
  return rows[0] ? { says, ...rows[0] } : null;
}

module.exports = { ENTERED_BY, namesOf, placesOf, record, enteredBy, lastChange, decision };
