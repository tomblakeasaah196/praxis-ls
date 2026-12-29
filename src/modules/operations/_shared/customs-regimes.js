/**
 * The company's customs regimes: one list for every service (FIL-01).
 *
 * The five regimes were written in the file forms of every service, in the
 * transit order's rules, its validator, its table and its printed page, so one a
 * company added to a service reached its orders as "another regime" typed by
 * hand. They are rows of `dictionary_ref` now, like the container types: kept in
 * Master Data, Operating Standards, or added from the order itself, and read
 * by the forms (standard-fields.js) and by the transit order.
 *
 * Fourteen are shipped since 16210, each with its CAMCIS code, its direction and
 * when to use it. How the two codes are written is `@praxis/shared` customsRegime.
 *
 * A retired regime is no longer offered and keeps its name on what already
 * carries it.
 */
"use strict";

const { customsRegime } = require("@praxis/shared");
const { AppError } = require("../../../utils/errors");

const KIND = "CUSTOMS_REGIME";
/** The meaning a service's form gives its regime field: that field takes the library as its choices. */
const ROLE = "CUSTOMS_REGIME";

async function list(client) {
  const { rows } = await client.query(
    `SELECT code::text AS code, name_fr, name_en, extra, is_active
       FROM dictionary_ref WHERE kind = '${KIND}' ORDER BY sort_order, code`,
  );
  return rows;
}

const words = (r) => ({ fr: r.name_fr || r.name_en, en: r.name_en || r.name_fr });
const facts = (r) => r.extra || {};
const offered = (rows) => rows.filter((r) => r.is_active !== false);
const codes = (rows) => offered(rows).map((r) => r.code);
const find = (rows, code) => rows.find((r) => r.code.toUpperCase() === String(code || "").trim().toUpperCase()) || null;

/** One as a form's choice: "IMP (IM4) Home Use", with when to use it and which way the goods go. */
const asOption = (r) => {
  const w = words(r);
  const x = facts(r);
  const direction = customsRegime.direction(r.code, x);
  return {
    value: r.code,
    label_fr: customsRegime.label(r.code, x.camcis, w.fr),
    label_en: customsRegime.label(r.code, x.camcis, w.en),
    ...(x.when_fr || x.when_en ? { hint_fr: x.when_fr || x.when_en, hint_en: x.when_en || x.when_fr } : {}),
    ...(direction ? { direction } : {}),
    ...(r.is_active === false ? { retired: true } : {}),
  };
};

/** Import or export, as the company's list says of this regime, or as its code does. */
const directionOf = (rows, code) => {
  const row = find(rows, code);
  return customsRegime.direction(row ? row.code : code, row ? facts(row) : null);
};

/** Refuse a code the company does not have, naming those it has. */
function assertOffered(rows, code) {
  if (!code || codes(rows).includes(code)) return;
  throw new AppError("VALIDATION_ERROR", `Choose a customs regime from the list: ${codes(rows).join(", ")}.`, 422, { field: "customs_regime" });
}

/**
 * What the order prints: the regime asked for and no other (owner, 29/12/2026).
 *
 * The code is what the two signatures attest to (`regime_code`). Its names and
 * its CAMCIS code are the company's own list, which may be reworded later, so
 * they stand beside it (`regime_words`): signatures/printed-fields.js.
 *
 * `asSigned` is the list an order signed before 16210 was signed with, every
 * regime and the one ticked: its signature is a digest of all of them, so it is
 * still read by that list and by nothing newer.
 */
const forPrint = (rows, asked, asSigned = null) => {
  if (Array.isArray(asSigned)) return { regimes: asSigned.map((r) => ({ code: r.code, label: r.label, on: r.code === asked })) };
  const row = find(rows, asked);
  return { regime_code: asked || null, regime_words: row ? { camcis: facts(row).camcis || null, ...words(row) } : null };
};

module.exports = { KIND, ROLE, list, codes, asOption, directionOf, assertOffered, forPrint };
