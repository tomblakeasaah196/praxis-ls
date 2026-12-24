/**
 * Who reads a person's payslip (PAY-58; owner decision 23/12/2026).
 *
 * Whoever may not see salaries on Staff does not read payslips. The setting is
 * the same one contracts follow, `employee.salary` on the Field Visibility
 * screen, so the employee page, the contract and the payslip always agree.
 * Hidden from Finance and Management in a new company.
 *
 *   THE RUN         they still open it: the totals, what is owed to the CNPS and
 *                   the tax office, the checks and who is on it. Each person's
 *                   line comes without a figure, and `pay_hidden` says why.
 *   THE PAYSLIP     refused, with a sentence.
 *   THE PAY LIST    is not concerned: its own rule is in payroll.routes.js, and
 *                   it is how Finance knows what to transfer.
 *
 * A person's own payslips in My HR are theirs.
 */
"use strict";
const { AppError } = require("../../../utils/errors");
const { payHidden, FIELD_KEY } = require("../hr_contract/hr_contract.pay");
const { identityPrefix } = require("../../../shared/db/identity-schema");

const list = (v) => (Array.isArray(v) ? v : []);
const person = (p) => ({ employee_id: p.employee_id, employee_name: p.employee_name || null });

/**
 * One line of the run without its pay. Named fields only: the slip holds every
 * figure in a dozen places, and a field added to it later must stay hidden.
 */
function lineWithoutPay(item) {
  const b = item.breakdown || {};
  return {
    payroll_run_item_id: item.payroll_run_item_id,
    ...person(item),
    staff_no: item.staff_no || null,
    job_title: item.job_title || null,
    department: item.department || null,
    gross: null,
    net_pay: null,
    breakdown: {
      employment: b.employment ? { days: b.employment.days, period_days: b.employment.period_days } : null,
      warnings: list(b.warnings).map((w) => ({ code: w.code })),
    },
    previous_gross: null,
    previous_net: null,
    has_email: item.has_email,
    payslip_emailed_at: item.payslip_emailed_at || null,
    payslip_email_error: item.payslip_email_error || null,
    acknowledged_at: item.acknowledged_at || null,
  };
}

/** A run as a reader who sees no pay gets it. Anything that is not a run is left alone. */
function runWithoutPay(run) {
  if (!run || !Array.isArray(run.items)) return run;
  return {
    ...run,
    items: run.items.map(lineWithoutPay),
    ...(run.summary ? {
      summary: {
        ...run.summary,
        // A warning can say how much was asked and how much was taken.
        warnings: list(run.summary.warnings).map((w) => ({ code: w.code, ...person(w), item_id: w.item_id || null })),
      },
    } : {}),
    changed: list(run.changed).map(person),
    corrections: [],
    pay_hidden: true,
  };
}

const refusal = () => new AppError(
  "PAYSLIP_HIDDEN",
  "Your role does not see what people are paid, so this payslip cannot be opened. Ask HR.",
  403,
);

/** The run for this reader: with the pay, or without. */
const forReader = async (req, run) => (run && Array.isArray(run.items) && (await payHidden(req)) ? runWithoutPay(run) : run);

/** Refuse a payslip to a reader who may not see the pay in it. */
async function assertSeesPayslips(req) {
  if (await payHidden(req)) throw refusal();
}

/**
 * The run as Praxis AI may read it for this person. The assistant masks an
 * answer by property name, and a slip states the pay under names the mask does
 * not know, so the same rule is applied here. Asked of the LIVE schema, where
 * the setting is kept, also while the assistant works in TEST.
 */
async function forAssistant(client, run, user) {
  if (!run || !Array.isArray(run.items) || !user || user.is_ceo === true) return run;
  const idp = await identityPrefix(client);
  const { rows } = await client.query(
    `SELECT 1 FROM ${idp}field_visibility fv
       JOIN ${idp}user_role ur ON ur.role_id = fv.role_id
      WHERE ur.user_id = $1 AND fv.field_key = $2 AND fv.visibility <> 'visible' LIMIT 1`,
    [user.user_id || null, FIELD_KEY],
  );
  return rows.length ? runWithoutPay(run) : run;
}

module.exports = { runWithoutPay, forReader, forAssistant, assertSeesPayslips, refusal };
