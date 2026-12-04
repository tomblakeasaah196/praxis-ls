/** AI action manifest (AI_READINESS Rule 1) for HR contracts. */
"use strict";

const service = require("./hr_contract.service");
const validator = require("./hr_contract.validator");

/**
 * What a contract says and what is wrong with it, as the editor shows it: the
 * resolved fields with where each value came from, and the review. The
 * wording itself is not returned (it is long, and the AI cites the contract
 * rather than quoting it).
 */
async function reviewOf(client, id) {
  const engine = require("./hr_contract.engine");
  const w = await engine.workspace(client, id);
  if (!w) return null;
  return {
    hr_contract_id: w.contract.hr_contract_id,
    title: w.title,
    kind: w.kind,
    language: w.language,
    status: w.contract.status,
    fields: w.fields.filter((f) => f.shown).map((f) => ({ key: f.key, value: f.text, source: f.source })),
    clauses: w.clauses.map((c) => ({ key: c.key, title: c.title, enabled: c.enabled, applies: c.applies, changed: c.changed })),
    review: w.review,
  };
}

module.exports = {
  entity: "hr_contract",
  module_key: "MOD-12",
  screens: ["employees"],

  reads: [
    { key: "list_contracts", service: service.list, permission: { module: "MOD-12", action: "view" }, describe: "List HR contracts and letters: EMPLOYMENT (fixed term or permanent), INTERNSHIP, CONSULTANCY, AMENDMENT, OFFER_LETTER, CONFIRMATION, TERMINATION." },
    { key: "get_contract", service: service.get, permission: { module: "MOD-12", action: "view" }, describe: "Get one contract by id." },
    { key: "get_contract_review", service: reviewOf, permission: { module: "MOD-12", action: "view" }, describe: "Read a contract as its editor shows it: every field's value and where it came from (the contract, the employee file, the company, the settings or a default), which clauses apply, which were changed from the standard wording, and the compliance review (missing fields, a fixed term over the legal maximum, a probation too long, hours above the statutory week)." },
  ],

  writes: [
    {
      key: "create_contract",
      service: (c, p, actor) => service.create(c, { data: p, actor }),
      schema: validator.schemas.create,
      permission: { module: "MOD-12", action: "create" },
      confirm: true,
      describe: "Create a contract or letter for an employee. The wording is seeded from the company's template for that kind and language; an AMENDMENT needs amends_contract_id, the contract it changes. Values the wording needs that are not on the employee file go in `fields` (for example duties, objectives, scope, reports_to, school_name, supervisor).",
    },
    {
      key: "update_contract",
      service: (c, p, actor) => (({ hr_contract_id, ...patch }) => service.update(c, { id: hr_contract_id, patch, actor }))(p),
      schema: validator.schemas.aiUpdate,
      permission: { module: "MOD-12", action: "edit" },
      confirm: true,
      describe: "Update a DRAFT contract's terms or typed field values (`fields`). Past DRAFT only the recorded terms (dates, probation, notice) may change, never the wording.",
    },
    {
      key: "set_contract_status",
      service: (c, p, actor) => service.setStatus(c, { id: p.hr_contract_id, status: p.status, actor }),
      schema: validator.schemas.aiStatus,
      permission: { module: "MOD-12", action: "edit" },
      confirm: true,
      describe: "Advance a contract (DRAFT, ISSUED, SIGNED, ENDED). ISSUED fixes every value and is refused while the review has an error.",
    },
  ],
};
