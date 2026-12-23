"use strict";
/**
 * The approval steps of one record, in order, for the paper it is printed on.
 *
 * A printed sheet used to draw three fixed boxes whatever chain was set, so one
 * approver left an empty box nobody would ever sign (launch review CST-08,
 * 23/12/2026: "one approver means one box"). The boxes are read from the same
 * place the approvals are:
 *
 *   sent for approval, or decided   the steps it really went through, with who
 *                                   acted and when, then the steps still ahead;
 *   never sent, or sent back        the chain as it is set today, for this amount.
 *
 * No chain at all is an empty list: the template decides what a sheet nobody
 * has to approve looks like.
 */
const { identityPrefix } = require("../../shared/db/identity-schema");
const executor = require("./executor");

const DONE = new Set(["APPROVED", "VALIDATED"]);

/**
 * The steps of the LAST round only. A costing reopened and approved again has
 * two rounds on record; the paper shows the one that stands.
 */
function lastRound(tasks) {
  let round = [];
  for (const t of tasks) {
    const before = round[round.length - 1];
    if (before && (Number(t.step_seq) <= Number(before.step_seq) || before.status === "REJECTED" || before.status === "CANCELLED")) round = [];
    round.push(t);
  }
  return round;
}

/** The steps set for an event at this amount, in the shape a box is drawn from. */
async function stepsAsSet(client, { eventTypeKey, amountXaf }) {
  const wf = await executor.workflowFor(client, eventTypeKey);
  if (!wf) return [];
  const id = await identityPrefix(client);
  const { rows } = await client.query(
    `SELECT ws.step_seq, ws.step_kind, ws.min_amount_xaf, ws.max_amount_xaf, r.name AS role
       FROM workflow_step ws
       LEFT JOIN ${id}role r ON r.role_id = ws.role_id
      WHERE ws.workflow_id = $1 AND ws.retired_at IS NULL
      ORDER BY ws.step_seq`,
    [wf.workflow_id],
  );
  return executor.applicableSteps(rows, amountXaf)
    .map((s) => ({ seq: Number(s.step_seq), kind: s.step_kind, role: s.role || null, name: null, title: null, at: null }));
}

/**
 * @param {object}  opts.sent  the record is waiting for approval, or decided
 * @returns {Promise<Array<{seq,kind,role,name,title,at}>>}
 */
async function recordSteps(client, { entityRef, eventTypeKey, amountXaf = null, sent = false, decided = false }) {
  const set = decided ? [] : await stepsAsSet(client, { eventTypeKey, amountXaf });
  if (!sent && !decided) return set;
  const id = await identityPrefix(client);
  const { rows } = await client.query(
    `SELECT at.status, at.acted_at, ws.step_seq, ws.step_kind, r.name AS role,
            COALESCE(e.signatory_name, u.full_name) AS name, e.job_title AS title
       FROM approval_task at
       JOIN workflow_step ws ON ws.workflow_step_id = at.workflow_step_id
       LEFT JOIN ${id}role r ON r.role_id = COALESCE(at.assigned_role_id, ws.role_id)
       LEFT JOIN ${id}app_user u ON u.user_id = at.acted_by
       LEFT JOIN ${id}employee e ON e.employee_id = u.employee_id
      WHERE at.entity_ref = $1
      ORDER BY at.created_at, ws.step_seq`,
    [entityRef],
  );
  const walked = lastRound(rows)
    .filter((t) => (decided ? DONE.has(t.status) : DONE.has(t.status) || t.status === "PENDING"))
    .map((t) => ({
      seq: Number(t.step_seq), kind: t.step_kind, role: t.role || null,
      name: DONE.has(t.status) ? t.name || null : null,
      title: DONE.has(t.status) ? t.title || null : null,
      at: DONE.has(t.status) ? t.acted_at : null,
    }));
  const reached = walked.length ? walked[walked.length - 1].seq : 0;
  return walked.concat(set.filter((s) => s.seq > reached));
}

module.exports = { recordSteps, lastRound };
