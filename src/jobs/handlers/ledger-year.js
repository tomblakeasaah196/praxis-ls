/**
 * Worker job: open the accounting months a company is about to need, for one
 * tenant environment (PAY-02).
 *
 * On 10/12/2026 neither LIVE nor TEST had a single accounting period, so every
 * posting failed, payroll included. Migration 15260 opened 2027 and opens a new
 * company's first year; this job makes sure no January ever arrives without
 * its months again (owner, 10/12/2026: "automatically every December").
 *
 * For each company it opens:
 *   - the CURRENT year, if its books have already started (a December that
 *     was missed is made good in January, the morning it is noticed); and
 *   - from 1 December, NEXT year.
 * Never a year before the company's books start: a company whose books start
 * in 2027 is not given 2026 by a job run in December 2026.
 *
 * `ledger_open_year` (15260) is idempotent and never overlaps a period the
 * company already has, so running this every day changes nothing on the days
 * it has nothing to do.
 *
 * Job data: { tenantMeta, env }.
 */
"use strict";

const registry = require("../../services/tenant/registry.service");
const { logger } = require("../../config/logger");

/** No company's books start before this (owner, 10/12/2026; 15260 agrees). */
const FIRST_BOOKS_YEAR = 2027;

/**
 * The years to open for a company whose books start in `startYear` (null: it
 * has no period at all, which 15260 should have made impossible, and which
 * would refuse every payroll), on `today`. Pure.
 */
function yearsDue(startYear, today = new Date()) {
  const year = today.getUTCFullYear();
  const start = startYear || FIRST_BOOKS_YEAR;
  const out = [];
  if (year >= start) out.push(year);
  if (today.getUTCMonth() === 11 && year + 1 >= start) out.push(year + 1);
  return out;
}

/** Open what is due on one already-open tenant connection. Exported for tests. */
async function openOn(client, { today = new Date() } = {}) {
  const { rows: entities } = await client.query(
    `SELECT e.entity_id, EXTRACT(YEAR FROM MIN(p.starts_on))::int AS start_year
       FROM corporate_entity e
       LEFT JOIN accounting_period p ON p.entity_id = e.entity_id
      GROUP BY e.entity_id`,
  );
  let months = 0;
  for (const e of entities) {
    for (const y of yearsDue(e.start_year, today)) {
      const { rows } = await client.query("SELECT ledger_open_year(current_schema(), $1, $2) AS n", [e.entity_id, y]);
      months += Number(rows[0] && rows[0].n) || 0;
    }
  }
  return { entities: entities.length, months };
}

module.exports = async function ledgerYear(job) {
  const { tenantMeta, env = "live" } = job.data || {};
  if (!tenantMeta) throw new Error("ledger-year job needs tenantMeta");
  const out = await registry.withTenantConnection(tenantMeta, env, (c) => openOn(c));
  if (out.months) logger.info({ tenant: tenantMeta.slug, env, ...out }, "[ledger] accounting months opened");
  return out;
};

module.exports.openOn = openOn;
module.exports.yearsDue = yearsDue;
