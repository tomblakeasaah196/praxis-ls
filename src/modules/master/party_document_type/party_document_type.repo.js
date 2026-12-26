/** KYC / compliance document-type registry (MOD-03). Shared registry kit. */
"use strict";
const { plain, paperOf } = require("@praxis/shared/rules/same-paper");
const { DOCUMENT_TYPES } = require("@praxis/shared/data/shipped-names");
const { AppError } = require("../../../utils/errors");
const { build } = require("../_shared/registry");

/** Whose papers a line is about: two lists that share nobody may each have a passport. */
const SIDES = { BOTH: ["CLIENT", "SUPPLIER"], ALL: ["CLIENT", "SUPPLIER", "ENTITY", "EMPLOYEE"] };
const sidesOf = (line) => SIDES[line.applies_to || "BOTH"] || [line.applies_to];

const isSamePaper = (a, b) => {
  const names = (x) => [x.name, DOCUMENT_TYPES[x.name]].filter(Boolean).map(plain);
  const paper = (x) => paperOf(x.name) || paperOf(x.code);
  return names(a).some((n) => names(b).includes(n)) || (Boolean(paper(a)) && paper(a) === paper(b));
};

/**
 * One paper is one line of the list (PPL-07). Under a second name it was asked
 * of every client twice, and counted twice among what they still had to send.
 * A company that has two already keeps both, and can switch one off.
 */
async function oneLineAPaper(c, { before, after }) {
  const back = Boolean(before) && before.is_active === false && after.is_active === true;
  if (before && !back && before.name === after.name && before.applies_to === after.applies_to) return;
  const { rows } = await c.query("SELECT document_type_id, code, name, applies_to, is_active FROM party_document_type");
  const twins = rows.filter((r) => (!before || r.document_type_id !== before.document_type_id)
    && sidesOf(r).some((s) => sidesOf(after).includes(s)) && isSamePaper(r, after));
  const twin = twins.find((r) => r.is_active !== false) || (back ? null : twins[0]);
  if (!twin) return;
  if (twin.is_active === false) {
    throw new AppError("SAME_PAPER", `"${twin.name}" is the same paper and is on this list already, deactivated. Activate it instead.`, 409);
  }
  throw new AppError("SAME_PAPER", `"${twin.name}" is the same paper and is on this list already. A second line would ask for it twice.`, 409);
}
// The `writable` allow-list closes mass-assignment (a request cannot set
// is_system) and is what the write-route CI gate keys on for this module.
module.exports = build({
  table: "party_document_type",
  pk: "document_type_id",
  moduleKey: "MOD-03",
  label: "party_document_type",
  guard: oneLineAPaper,
  writable: [
    "code", "name", "applies_to", "requires_expiry", "requires_issuing_authority", "default_severity", "is_active",
    // Applicability + required-ness (PR3 §3.1/§11). NULL/empty scope = applies to
    // all; `is_required=false` = tracked-if-present, never raises a missing flag.
    "is_required", "applies_to_categories", "applies_to_countries", "kyc_tier",
    // The ACTIVATION set (14030): flagged types are the 360's "Required to
    // activate" checklist AND what `canVerify` demands before verification. A
    // separate question from `is_required`, which is advisory-only.
    // (`exempt_outside_country` is deliberately NOT writable: it is jurisdiction
    // data this product seeds — 'CM' on the ACF — not a per-tenant preference.)
    "required_for_activation",
  ],
});
