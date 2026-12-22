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
const PAY_KEYS = new Set(["gross_salary", "gross_salary_words"]);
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
    // Pay travels under its own name, so a person who may not see salaries is
    // not told one here; an amendment's list of changes states it in words.
    fields: w.fields.filter((f) => f.shown && f.key !== "changes").map((f) => (PAY_KEYS.has(f.key)
      ? { key: f.key, [f.key]: f.text, source: f.source }
      : { key: f.key, value: f.text, source: f.source })),
    clauses: w.clauses.map((c) => ({ key: c.key, title: c.title, enabled: c.enabled, applies: c.applies, changed: c.changed })),
    review: w.review,
  };
}

/**
 * A contract row without its text. The wording is long and is not quoted, and
 * once issued it states the pay in prose, which the field mask cannot see
 * (PEO-07): the figures stay as `gross_salary`, which it can.
 */
function withoutText(row) {
  if (!row) return row;
  const out = { ...row };
  delete out.body_md;
  delete out.clauses;
  delete out.acceptance;
  if (out.fields && typeof out.fields === "object") {
    out.fields = { ...out.fields };
    delete out.fields.changes;
  }
  return out;
}
const listOf = async (client, q) => (await service.list(client, q)).map(withoutText);
const oneOf = async (client, id) => withoutText(await service.get(client, id));

module.exports = {
  entity: "hr_contract",
  module_key: "MOD-12",
  screens: ["employees"],

  reads: [
    { key: "list_contracts", service: listOf, permission: { module: "MOD-12", action: "view" }, describe: "List HR contracts and letters: EMPLOYMENT (fixed term or permanent), INTERNSHIP, CONSULTANCY, AMENDMENT, OFFER_LETTER, CONFIRMATION, TERMINATION." },
    { key: "get_contract", service: oneOf, permission: { module: "MOD-12", action: "view" }, describe: "Get one contract by id." },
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
      key: "issue_contract",
      service: (c, p, actor) => service.setStatus(c, { id: p.hr_contract_id, status: "ISSUED", actor }),
      schema: validator.schemas.aiIssue,
      permission: { module: "MOD-12", action: "edit" },
      confirm: true,
      describe: "Issue a DRAFT contract: every value is fixed and it takes its number. Refused while the review has an error.",
    },
    {
      key: "set_contract_status",
      service: (c, p, actor) => service.setStatus(c, { id: p.hr_contract_id, status: p.status, actor }),
      schema: validator.schemas.aiDecide,
      permission: { module: "MOD-12", action: "approve" },
      confirm: true,
      describe: "Record that an issued contract was SIGNED (on paper by both parties), or that a contract has ENDED. Both are decisions and need the approve right, as on screen. To issue a draft, use issue_contract.",
    },
  ],
};
