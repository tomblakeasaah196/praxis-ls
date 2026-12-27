/**
 * The company's customs regimes: one list for every service (FIL-01).
 *
 * The five regimes were written in the file forms of every service, in the
 * transit order's rules, its validator, its table and its printed page, so one a
 * company added to a service reached its orders as "another regime" typed by
 * hand. They are rows of `dictionary_ref` now, like the container types: added
 * in Financial Dictionary, Settings, or from the order itself, and read here by
 * the file, the costing request and the transit order.
 *
 * A retired regime is no longer offered and keeps its name on what already
 * carries it.
 */
"use strict";

const { AppError } = require("../../../utils/errors");

const KIND = "CUSTOMS_REGIME";
/** The meaning a service's form gives its regime field: that field takes the library as its choices. */
const ROLE = "CUSTOMS_REGIME";

async function list(client) {
  const { rows } = await client.query(
    `SELECT code::text AS code, name_fr, name_en, is_active
       FROM dictionary_ref WHERE kind = '${KIND}' ORDER BY sort_order, code`,
  );
  return rows;
}

const words = (r) => ({ fr: r.name_fr || r.name_en, en: r.name_en || r.name_fr });
const offered = (rows) => rows.filter((r) => r.is_active !== false);
const codes = (rows) => offered(rows).map((r) => r.code);

/** The library as a form's choices: "IM4 (Home Use)". */
const asOptions = (rows) => rows.map((r) => {
  const w = words(r);
  return { value: r.code, label_fr: `${r.code} (${w.fr})`, label_en: `${r.code} (${w.en})`, ...(r.is_active === false ? { retired: true } : {}) };
});

const isRegimeField = (f) => f.facet_role === ROLE && f.data_type === "SELECT";

/**
 * The fields of a form with the library as the regime field's choices, whatever
 * list was written in that version of the form. An empty library changes nothing.
 */
async function onFields(client, fields) {
  if (!fields.some(isRegimeField)) return fields;
  const options = asOptions(await list(client));
  return options.length ? fields.map((f) => (isRegimeField(f) ? { ...f, options_json: options } : f)) : fields;
}

/** Refuse a code the company does not have, naming those it has. */
function assertOffered(rows, code) {
  if (!code || codes(rows).includes(code)) return;
  throw new AppError("VALIDATION_ERROR", `Choose a customs regime from the list: ${codes(rows).join(", ")}.`, 422, { field: "customs_regime" });
}

/** What the order prints: every regime offered, and the one asked for even when it is retired since. */
const forPrint = (rows, asked) => {
  const shown = rows.filter((r) => r.is_active !== false || r.code === asked).map((r) => ({ code: r.code, label: words(r), on: r.code === asked }));
  return asked && !shown.some((r) => r.on) ? [...shown, { code: asked, label: null, on: true }] : shown;
};

module.exports = { KIND, ROLE, list, codes, asOptions, onFields, assertOffered, forPrint };
