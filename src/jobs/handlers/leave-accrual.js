/**
 * Worker job: post monthly leave accrual for one tenant environment (MOD-15).
 *
 * ── WHY ACCRUAL IS A JOB AND NOT A COMPUTED COLUMN ─────────────────────────
 *
 * "Months employed × rate" looks like something to derive on read, and deriving
 * it is wrong the first time anything changes: alter the rate and last year's
 * approved balance silently re-computes under the new rule, so a manager who
 * approved 18 days against 18 accrued finds they approved against 15. Posting
 * makes entitlement a fact with a date on it — the month it was earned, at the
 * rate in force then.
 *
 * ── WHY RE-RUNNING THIS IS FREE ────────────────────────────────────────────
 *
 * A monthly job WILL be re-run by hand — after a deploy, after a failure, after
 * somebody wonders whether it ran at all. `ux_leave_ledger_accrual` (0696) is a
 * unique index on (employee, type, year, month) for ACCRUAL rows and the insert
 * is ON CONFLICT DO NOTHING, so a second run posts nothing rather than handing
 * the whole workforce another month of leave. That property is the reason the
 * month is stored on the row.
 *
 * ── WHAT IT WILL NOT DO ────────────────────────────────────────────────────
 *
 * It never accrues past `max_days_per_year`, and it never accrues for a month
 * the employee had not started — `accrualMonths` requires service from the
 * first of the month, because crediting a full month's entitlement for eleven
 * days of it is a gift the employer did not make.
 *
 * Types with no `accrual_days_per_month` are not banked month by month: sick
 * and maternity leave get their whole yearly allowance once, on 1 January or
 * on the hire date in the first year (owner, 16 Dec 2026). Before 15450 they
 * got nothing, so every sick-leave approval was refused for "0 days".
 *
 * Job data: { tenantMeta, env }.
 */
"use strict";
const registry = require("../../services/tenant/registry.service");
const repo = require("../../modules/hr/leave_allowance/leave_allowance.repo");
const { accrueEmployee } = require("../../modules/hr/leave_allowance/leave.accrual");
const rules = require("../../modules/hr/leave_allowance/leave.rules");
const { logger } = require("../../config/logger");
const { companyToday } = require("../../services/documents/numbering.service");

/** Accrue for one already-open tenant connection. Exported for tests.
 *  Every type with an allowance is visited (15450): monthly types earn, yearly
 *  ones are granted once, personal allowances are topped up, and last year's
 *  unused annual leave lapses. Personal allowances are read once, not per
 *  person and type. */
async function accrueOn(client, { today = null } = {}) {
  const upto = today ? today.toISOString().slice(0, 10) : await companyToday(client);
  const year = Number(upto.slice(0, 4));

  const types = (await repo.listTypes(client)).filter((t) => rules.grantKind(t) !== "none");
  if (!types.length) return { employees: 0, posted: 0, types: 0 };

  const roster = await repo.accrualRoster(client);
  const own = new Map(
    (await repo.listOverrides(client)).map((o) => [`${o.employee_id}:${o.leave_type_id}`, o]),
  );
  let posted = 0;

  for (const emp of roster) {
    for (const type of types) {
      const override = own.get(`${emp.employee_id}:${type.leave_type_id}`) || null;
      posted += await accrueEmployee(client, { emp, type, upto, year, override });
    }
  }

  return { employees: roster.length, types: types.length, posted };
}

module.exports = async function leaveAccrual(job) {
  const { tenantMeta, env = "live" } = job.data || {};
  if (!tenantMeta) throw new Error("leave-accrual job needs tenantMeta");
  const out = await registry.withTenantConnection(tenantMeta, env, (c) => accrueOn(c));
  logger.info({ tenant: tenantMeta.slug, env, ...out }, "[leave] accrual posted");
  return out;
};

module.exports.accrueOn = accrueOn;
module.exports.accrueEmployee = accrueEmployee;
