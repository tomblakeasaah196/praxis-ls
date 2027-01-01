/**
 * Employee earnings repo (variable pay). Shared by appraisal (creates a reward)
 * and payroll (consumes it into gross, then marks it applied). All SQL here.
 */
"use strict";

const { companyToday } = require("../../../services/documents/numbering.service");

module.exports = {
  /**
   * Create or update an earning keyed by source_ref. Returns the row, or null
   * when the existing earning is already APPLIED (locked — can't change a paid one).
   */
  async upsertFromSource(client, { employee_id, entity_id, period_code, kind = "BONUS", label = null, amount, source_ref, created_by = null }) {
    const { rows } = await client.query(
      `INSERT INTO employee_earning (employee_id, entity_id, period_code, kind, label, amount, source_ref, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       ON CONFLICT (source_ref) WHERE source_ref IS NOT NULL
       DO UPDATE SET amount = EXCLUDED.amount, label = EXCLUDED.label, period_code = EXCLUDED.period_code,
                     kind = EXCLUDED.kind, status = 'PENDING', updated_at = now()
             WHERE employee_earning.status = 'PENDING'
       RETURNING *`,
      [employee_id, entity_id, period_code, kind, label, amount, source_ref, created_by],
    );
    return rows[0] || null;
  },

  /**
   * The month whose payroll will pay an earning recorded now: this month, or
   * the first one after it whose run is not validated yet. A run that is only
   * computed still counts: recomputing it picks the earning up.
   */
  async nextPayMonth(client, entityId, today = null) {
    const { rows } = await client.query(
      `SELECT to_char(m.month, 'YYYY-MM') AS code
         FROM generate_series(date_trunc('month', $2::date), date_trunc('month', $2::date) + interval '24 months', interval '1 month') AS m(month)
        WHERE NOT EXISTS (
          SELECT 1 FROM payroll_run r
           WHERE r.entity_id = $1 AND r.period_code = to_char(m.month, 'YYYY-MM')
             AND r.status IN ('VALIDATED','DISBURSED'))
        ORDER BY m.month LIMIT 1`,
      [entityId, today || (await companyToday(client, entityId))],
    );
    return rows[0].code;
  },

  /**
   * PENDING earnings a run of this month pays, grouped per employee: the
   * month's own, and any left from a month before. One recorded after its month
   * was computed used to stay behind for good.
   */
  async pendingByEntityPeriod(client, entityId, periodCode) {
    const { rows } = await client.query(
      "SELECT employee_id, SUM(amount)::numeric(18,2) AS total, " +
        "json_agg(json_build_object('earning_id', employee_earning_id, 'label', label, 'kind', kind, 'amount', amount)) AS lines " +
        "FROM employee_earning WHERE entity_id = $1 AND period_code <= $2 AND status = 'PENDING' " +
        "GROUP BY employee_id",
      [entityId, periodCode],
    );
    return rows;
  },

  /**
   * Consume the earnings this run PAID, once it is validated: the ones on one of
   * its payslips, each line naming its own (`ref`). It used to take every
   * waiting earning of the company and month, so a reward added between Compute
   * and Validate read "Paid" and was on nobody's payslip.
   *
   * `period_code` becomes the run's month: the month it was paid in.
   */
  async markAppliedForRun(client, { runId, periodCode }) {
    const { rows } = await client.query(
      `UPDATE employee_earning e
          SET status = 'APPLIED', payroll_run_id = $1, period_code = $2, updated_at = now()
        WHERE e.status = 'PENDING'
          AND EXISTS (
            SELECT 1 FROM payroll_run_item i,
                   jsonb_array_elements(coalesce(i.breakdown->'cash_lines', '[]'::jsonb)) AS line
             WHERE i.payroll_run_id = $1 AND i.employee_id = e.employee_id
               AND line->>'ref' = 'employee_earning:' || e.employee_earning_id)
        RETURNING e.employee_earning_id`,
      [runId, periodCode],
    );
    return rows.length;
  },

  /** The run was cancelled before it was paid: what it had paid waits again. */
  async unapplyForRun(client, runId) {
    const { rows } = await client.query(
      `UPDATE employee_earning SET status = 'PENDING', payroll_run_id = NULL, updated_at = now()
        WHERE payroll_run_id = $1 AND status = 'APPLIED' RETURNING employee_earning_id`,
      [runId],
    );
    return rows.length;
  },

  /** Take back an earning nobody has been paid. Null when it is paid or absent. */
  async withdrawPending(client, sourceRef) {
    const { rows } = await client.query(
      "DELETE FROM employee_earning WHERE source_ref = $1 AND status = 'PENDING' RETURNING *",
      [sourceRef],
    );
    return rows[0] || null;
  },

  /** Reward lookups for a set of source refs (e.g. appraisal list decoration). */
  async bySourceRefs(client, refs) {
    if (!refs || !refs.length) return {};
    const { rows } = await client.query(
      "SELECT source_ref, amount, status, period_code, label FROM employee_earning WHERE source_ref = ANY($1)",
      [refs],
    );
    const m = {};
    for (const r of rows) m[r.source_ref] = r;
    return m;
  },
};
