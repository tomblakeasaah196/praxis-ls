"use strict";

/**
 * A tenant's approval chain, and its answers as the Approvals screen gives them.
 * `connection` answers the suite's own connection, made in its beforeAll, and
 * `boss` whoever answers.
 */
module.exports = (connection, boss) => {
  const one = async (sql, params) => (await connection().query(sql, params)).rows[0];

  /** One approval step on what this event asks for; from `min` francs up when it is given. */
  async function chainOn(eventKey, { min = null } = {}) {
    const { workflow_id: id } = await one(
      `INSERT INTO workflow (event_type_id, name, is_active)
       SELECT event_type_id, 'Chain ' || key, true FROM event_type WHERE key = $1 RETURNING workflow_id`,
      [eventKey],
    );
    await connection().query("INSERT INTO workflow_step (workflow_id, step_seq, step_kind, min_amount_xaf) VALUES ($1, 1, 'APPROVE', $2)", [id, min]);
  }

  /** What waits on a record, if anything does. */
  const waiting = (entityRef) => one("SELECT * FROM approval_task WHERE entity_ref = $1 AND status = 'PENDING'", [entityRef]);

  async function answer(entityRef, action, note = null) {
    const { approval_task_id: approvalTaskId } = await waiting(entityRef);
    return require("../../../src/modules/workflow/workflow.service")
      .actApproval(connection(), { approvalTaskId, action, note, actor: { ...boss(), is_ceo: true } });
  }

  return { chainOn, waiting, answer };
};
