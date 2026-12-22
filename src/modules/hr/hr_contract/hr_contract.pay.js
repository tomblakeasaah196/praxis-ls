/**
 * Who sees the pay on a contract (PEO-07; owner decision 22/12/2026).
 *
 * Whoever may not see salaries on Staff does not see them on Contracts, and
 * cannot open the contract's PDF. The grant is the same one, the field key
 * `employee.salary` on the Field Visibility screen, resolved on the identity
 * schema, so a role hidden from one is hidden from the other.
 *
 *   LISTS AND RECORDS  the figure comes back empty, and `pay_hidden` says why,
 *                      so the screen can write "Hidden" instead of a blank.
 *   THE DOCUMENT       refused, with a sentence. A contract printed with a hole
 *                      where the salary goes looks like a contract that agreed
 *                      no salary, and would be believed.
 *
 * The person's own contract in My HR is not concerned: it is theirs.
 */
"use strict";
const { AppError } = require("../../../utils/errors");
const { maskData, maskedKeysFor } = require("../../../shared/rbac/field-mask");

const FIELD_KEY = "employee.salary";

const record = (v) => Boolean(v) && typeof v === "object" && !Array.isArray(v);

/**
 * One contract row, or a list of them, without the pay. `body_md` is the whole
 * text as it was issued and `fields.changes` is the sentence of an amendment:
 * both state the figure in words, so they go with it.
 */
function hidePay(data) {
  if (Array.isArray(data)) return data.map(hidePay);
  if (!record(data)) return data;
  const out = maskData(data, [FIELD_KEY]);
  if ("body_md" in out) out.body_md = null;
  if (record(out.fields) && "changes" in out.fields) out.fields = { ...out.fields, changes: null };
  out.pay_hidden = true;
  return out;
}

/** The fields of the editor that say the pay, and an amendment's sentence that repeats it. */
const PAY_FIELDS = new Set(["gross_salary", "gross_salary_words", "changes"]);

/** The editor's read without the pay: the record, and every field that states it. */
function hideWorkspace(w) {
  return {
    ...w,
    contract: hidePay(w.contract),
    fields: (w.fields || []).map((f) => (PAY_FIELDS.has(f.key) ? { ...f, raw: null, text: null, hidden: true } : f)),
    pay_hidden: true,
  };
}

/** Is pay hidden from this reader? Resolved on the identity schema, never inside a tenant callback. */
async function payHidden(req) {
  return (await maskedKeysFor(req.identityDb, req.user)).includes(FIELD_KEY);
}

const refusal = () => new AppError(
  "CONTRACT_PAY_HIDDEN",
  "This contract states the person's pay, which your role does not see. Ask HR to open it for you.",
  403,
);

/** Refuse the document itself to a reader who may not see the pay in it. */
async function assertSeesPay(req) {
  if (await payHidden(req)) throw refusal();
}

/**
 * What a reader who sees no pay may send back on an edit. Their screen holds an
 * empty salary, and saving another field must not write that over the figure.
 */
function keepHiddenPay(patch) {
  const out = { ...patch };
  for (const key of ["gross_salary", "body_md"]) if (out[key] === null) delete out[key];
  return out;
}

module.exports = { hidePay, hideWorkspace, payHidden, assertSeesPay, keepHiddenPay, refusal, FIELD_KEY };
