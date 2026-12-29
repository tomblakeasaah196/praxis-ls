"use strict";
/**
 * The lists every form picks from (`dictionary_ref`, Operating Standards, MOD-84):
 * customs regimes, container types, load modes, document types, units and the rest.
 *
 * One shape for all of them, a code and a name in two languages, and `extra` for
 * the facts of the kinds that have some:
 *
 *   CONTAINER_TYPE   { teu, size, family, aliases, marks_token }. TEU and size are
 *                    compulsory: `Number(undefined) || 0` counts the box as zero
 *                    TEU, and without a size the rate card has nothing to look up.
 *                    Both fail silently, so they are refused at the door.
 *   CUSTOMS_REGIME   { camcis, direction, when_en, when_fr }, all optional: a
 *                    company outside Cameroon has no CAMCIS code to give.
 *   INCOTERM         { when_en, when_fr, sea_only }. The ICC's own eleven keep the
 *                    ICC's names (data/incoterms.js); others are the company's.
 *   WEIGHT_UNIT      { kg, symbol }. What one weighs in kilogrammes is compulsory:
 *                    costings and delivery notes convert by it.
 *
 * `extra` REPLACES the stored object on an edit, so a form sends the whole of it.
 */
const { z } = require("zod");
const { DIRECTIONS } = require("../rules/customs-regime");

const KINDS = Object.freeze([
  "SUBCATEGORY", "UNIT", "PROOF_SOURCE", "PROVIDER_KIND",
  "CONTAINER_TYPE", "LOAD_MODE", "DOCUMENT_TYPE",
  // 14130: the families a client document prints lines under.
  "CLIENT_HEADING",
  // 15910: the customs regimes, one list for every service (FIL-01).
  "CUSTOMS_REGIME",
  // 16212: two more that every service's form had its own copy of.
  "INCOTERM", "WEIGHT_UNIT",
]);

const given = (v) => v !== undefined && v !== null && v !== "";

const whenToUse = (x) => ["when_en", "when_fr"]
  .filter((k) => given(x[k]) && (typeof x[k] !== "string" || x[k].length > 400))
  .map((field) => ({ field, message: "When to use it has at most 400 characters." }));

const CHECKS = {
  CONTAINER_TYPE: (x) => [
    ...(typeof x.teu === "number" && x.teu > 0 ? [] : [{ field: "teu", message: "A container type needs a TEU greater than 0." }]),
    ...(x.size ? [] : [{ field: "size", message: "A container type needs a size: its rates are looked up by it." }]),
  ],
  CUSTOMS_REGIME: (x) => [
    ...(given(x.camcis) && !/^[A-Za-z0-9]{2,10}$/.test(String(x.camcis)) ? [{ field: "camcis", message: "A CAMCIS code has 2 to 10 letters and digits." }] : []),
    ...(given(x.direction) && !DIRECTIONS.includes(x.direction) ? [{ field: "direction", message: "A customs regime is an import, an export, or neither." }] : []),
    ...whenToUse(x),
  ],
  INCOTERM: whenToUse,
  WEIGHT_UNIT: (x) => [
    ...(typeof x.kg === "number" && x.kg > 0 ? [] : [{ field: "kg", message: "Say what one weighs in kilograms, more than 0." }]),
    ...(typeof x.symbol === "string" && x.symbol.trim() && x.symbol.length <= 12 ? [] : [{ field: "symbol", message: "Say how the unit is written after a figure, in 12 characters at most." }]),
  ],
};

/** What is wrong with the code itself. TBD is how "not sure yet" is stored, so no term may take it. */
const codeProblem = (kind, code) =>
  (kind === "INCOTERM" && (!/^[A-Za-z]{3}$/.test(code) || code.toUpperCase() === "TBD") ? "An Incoterm code has 3 letters, like FOB." : null);

/** What is wrong with a value's own facts, each in words. */
const extraProblems = (kind, extra) => (Object.prototype.hasOwnProperty.call(CHECKS, kind) ? CHECKS[kind](extra || {}) : []);

const names = {
  name_fr: z.string().trim().min(1, "Enter the French name."),
  name_en: z.string().trim().nullish(),
  extra: z.record(z.string(), z.any()).optional(),
  sort_order: z.number().int().optional(),
};

const create = z
  .object({
    kind: z.enum(KINDS),
    code: z.string().trim().min(1, "Type a code.").max(64, "A code has at most 64 characters."),
    ...names,
  })
  .superRefine((v, ctx) => {
    const code = codeProblem(v.kind, v.code);
    if (code) ctx.addIssue({ code: "custom", path: ["code"], message: code });
    for (const p of extraProblems(v.kind, v.extra)) ctx.addIssue({ code: "custom", path: ["extra", p.field], message: p.message });
  });

/** The code and the kind stay: files, rates and papers already hold them. */
const update = z.object({ ...names, name_fr: names.name_fr.optional(), is_active: z.boolean().optional() });

// Named exports: see common.js.
exports.KINDS = KINDS;
exports.create = create;
exports.update = update;
exports.extraProblems = extraProblems;
exports.codeProblem = codeProblem;
