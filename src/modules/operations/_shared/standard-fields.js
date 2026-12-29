/**
 * The company's own lists, as the choices of every service's form.
 *
 * Three questions are asked by nearly every service, and each version of each
 * form carried its own copy of the answers: the customs regime (FIL-01), the
 * Incoterm and the unit of a weight. Adding one meant a new version of every
 * form. They are lists of Operating Standards now (`dictionary_ref`, MOD-84), and
 * a form reads them here, whatever list was written in that version of it.
 *
 * One put away since is not offered, and keeps its name on what carries it.
 */
"use strict";

const { incoterms } = require("@praxis/shared");
const customsRegimes = require("./customs-regimes");

const names = (r) => ({ fr: r.name_fr || r.name_en, en: r.name_en || r.name_fr });
const hints = (x) => (x.when_fr || x.when_en ? { hint_fr: x.when_fr || x.when_en, hint_en: x.when_en || x.when_fr } : {});
const retired = (r) => (r.is_active === false ? { retired: true } : {});

/** "FCA (Free Carrier)", with when to use it. The ICC names its own terms, so theirs are written its way everywhere. */
const incotermOption = (r) => {
  const icc = incoterms.isCode(r.code);
  const x = r.extra || {};
  return {
    value: r.code,
    label_fr: icc ? incoterms.label(r.code, "fr") : `${r.code} (${names(r).fr})`,
    label_en: icc ? incoterms.label(r.code, "en") : `${r.code} (${names(r).en})`,
    ...hints(x),
    ...(x.sea_only === true ? { sea_only: true } : {}),
    ...retired(r),
  };
};

/** "tonne", how it is written after a figure ("t"), and what one weighs in kilogrammes. */
const unitOption = (r) => {
  const x = r.extra || {};
  return {
    value: r.code,
    label_fr: names(r).fr,
    label_en: names(r).en,
    ...(x.symbol ? { symbol: x.symbol } : {}),
    ...(Number(x.kg) > 0 ? { kg: Number(x.kg) } : {}),
    ...retired(r),
  };
};

const LISTS = [
  { kind: customsRegimes.KIND, asks: (f) => f.facet_role === customsRegimes.ROLE, option: customsRegimes.asOption },
  { kind: "INCOTERM", asks: (f) => f.facet_role === "INCOTERM", option: incotermOption },
  // The unit has no meaning of its own on a form: it belongs to the weight beside it.
  { kind: "WEIGHT_UNIT", asks: (f) => f.column_name === "weight_unit", option: unitOption },
];
const listOf = (f) => (f.data_type === "SELECT" ? LISTS.find((l) => l.asks(f)) : undefined);

/** The fields of a form with the company's lists as their choices. A list with nothing in it changes nothing. */
async function onFields(client, fields) {
  const kinds = [...new Set(fields.map(listOf).filter(Boolean).map((l) => l.kind))];
  if (!kinds.length) return fields;
  const { rows } = await client.query(
    `SELECT kind, code::text AS code, name_fr, name_en, extra, is_active
       FROM dictionary_ref WHERE kind = ANY($1) ORDER BY sort_order, code`,
    [kinds],
  );
  const choices = new Map(LISTS.map((l) => [l.kind, rows.filter((r) => r.kind === l.kind).map(l.option)]));
  return fields.map((f) => {
    const list = listOf(f);
    return list && choices.get(list.kind).length ? { ...f, options_json: choices.get(list.kind) } : f;
  });
}

/** What a fact of a unit is, read in SQL beside the column that holds the unit. */
const unitFact = (unit, fact) =>
  `(SELECT w.extra ->> '${fact}' FROM dictionary_ref w WHERE w.kind = 'WEIGHT_UNIT' AND w.code = ${unit})`;
/** What one of that unit weighs in kilogrammes, for `kilogrammes()`. */
const kgPerUnit = (unit) => `${unitFact(unit, "kg")}::numeric`;
const unitSymbol = (unit) => unitFact(unit, "symbol");

/** The Incoterms a service quotes on, without those the company put away. */
const quotedTerms = (st) =>
  `ARRAY(SELECT t FROM unnest(${st}.incoterms) AS t
          WHERE NOT EXISTS (SELECT 1 FROM dictionary_ref r WHERE r.kind = 'INCOTERM' AND r.code = t AND NOT r.is_active)) AS incoterms`;

module.exports = { onFields, kgPerUnit, unitSymbol, quotedTerms };
