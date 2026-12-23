/**
 * Appraisal (MOD-13). Rates an employee against a KPI target. On create, if a
 * kpi_target is linked and no explicit rating is supplied, the rating is computed
 * from attainment (actual ÷ target, 0–5). Guards that the employee is active.
 * Method surface matches the shared controller.
 */
"use strict";
const repo = require("./appraisal.repo");
const earningRepo = require("../payroll/earning.repo");
const events = require("./appraisal.events");
const { computeRating, weightedScore } = require("./appraisal.rules");
const employeeService = require("../../master/employees/employees.service");
const { emitEvent, audit, resolveActorId } = require("../../../shared/events/emit");
const { AppError } = require("../../../utils/errors");
const { assertNotOwn } = require("../../../shared/rbac/own-record");

const ref = (id) => "appraisal:" + id;

module.exports = {
  __entityMeta: { entity: "appraisal", table: "appraisal", pk: "appraisal_id", activeColumn: null },

  async list(client, q) {
    const rows = await repo.list(client, q);
    const rewards = await earningRepo.bySourceRefs(client, rows.map((r) => ref(r.appraisal_id)));
    return rows.map((r) => {
      const rw = rewards[ref(r.appraisal_id)];
      return { ...r, weighted_score: weightedScore(r.rating, r.weight), reward_amount: rw ? Number(rw.amount) : null, reward_status: rw ? rw.status : null, reward_month: rw ? rw.period_code : null, reward_label: rw ? rw.label : null };
    });
  },
  get: (client, id) => repo.findById(client, id),

  /** A page of ratings with each one's reward, and the true total. */
  async listPage(client, q) {
    const out = await repo.listPage(client, q);
    const rewards = await earningRepo.bySourceRefs(client, out.rows.map((r) => ref(r.appraisal_id)));
    return {
      total: out.total,
      rows: out.rows.map((r) => {
        const rw = rewards[ref(r.appraisal_id)];
        return { ...r, weighted_score: weightedScore(r.rating, r.weight), reward_amount: rw ? Number(rw.amount) : null, reward_status: rw ? rw.status : null, reward_month: rw ? rw.period_code : null, reward_label: rw ? rw.label : null };
      }),
    };
  },

  /**
   * The caller's own KPI lines (the legacy My HR list). A line from a round that
   * has not been released is not theirs to see yet: a rating there may be a
   * suggestion or a half-finished score. Lines outside any round (the old
   * hand-rated ones) are shown, and the working columns never leave the server.
   */
  async listMine(client, employeeId) {
    if (!employeeId) return [];
    const { rows } = await client.query(
      `SELECT a.appraisal_id, a.period_code, a.actual_value, a.rating, a.comments, a.created_at,
              kt.metric, kt.target_value, kt.weight
         FROM appraisal a
         LEFT JOIN kpi_target kt ON kt.kpi_target_id = a.kpi_target_id
         LEFT JOIN appraisal_cycle c ON c.appraisal_cycle_id = a.appraisal_cycle_id
        WHERE a.employee_id = $1
          AND (a.appraisal_cycle_id IS NULL OR c.status IN ('RELEASED','CLOSED'))
        ORDER BY a.period_code DESC, kt.metric`,
      [employeeId],
    );
    return rows.map((r) => ({ ...r, weighted_score: weightedScore(r.rating, r.weight) }));
  },

  /**
   * Recommend a performance reward — creates/updates a PENDING employee_earning
   * (a bonus) tied to this appraisal. Payroll adds it to gross next run; once a
   * validated run pays it, it locks (409 on further changes).
   *
   * It is filed under the MONTH that will pay it, the person's next one not yet
   * validated (PAY-01). It used to carry the round's code, which payroll never
   * looks for, so no reward was ever paid. `pay_month` tells the screen which.
   */
  async recommendReward(client, { id, amount, label = null, actor = {} }) {
    const a = await repo.findById(client, id);
    if (!a) throw new AppError("NOT_FOUND", "Appraisal not found", 404);
    if (!(Number(amount) >= 0)) throw new AppError("BAD_AMOUNT", "amount must be a non-negative number", 422);
    const own = await assertNotOwn(client, {
      actor, employeeId: a.employee_id, moduleKey: events.MODULE, action: "approve",
      message: "You cannot give yourself a reward. Ask a colleague who may approve appraisals",
    });
    const emp = await client.query("SELECT entity_id, to_char(terminated_on, 'YYYY-MM') AS left_month, to_char(terminated_on, 'DD/MM/YYYY') AS left_on FROM employee WHERE employee_id = $1", [a.employee_id]);
    const entityId = emp.rows[0] ? emp.rows[0].entity_id : null;
    if (!entityId) {
      throw new AppError("NO_COMPANY", "This person is not attached to a company, so no payroll would pay the reward. Set their company in Employees first", 422);
    }
    const payMonth = await earningRepo.nextPayMonth(client, entityId);
    const { left_month: leftMonth, left_on: leftOn } = emp.rows[0];
    if (leftMonth && leftMonth < payMonth) {
      throw new AppError("NO_PAYROLL_LEFT", `This person left on ${leftOn} and their last payroll is done, so no payroll would pay the reward`, 422);
    }
    // Printed on the payslip, so it names the round and never shows its code.
    const round = label ? null : (await repo.cycleName(client, a.appraisal_cycle_id)) || a.period_code;
    const earning = await earningRepo.upsertFromSource(client, {
      employee_id: a.employee_id, entity_id: entityId, period_code: payMonth,
      kind: "BONUS", label: label || `Appraisal reward · ${round}`, amount: Number(amount),
      source_ref: ref(id), created_by: await resolveActorId(client, actor.user_id),
    });
    if (!earning) throw new AppError("REWARD_LOCKED", "This reward was already paid in a validated payroll run and can't be changed", 409);
    await emitEvent(client, { eventTypeKey: events.UPDATED, moduleKey: events.MODULE, entityRef: ref(id), actorUserId: actor.user_id || null });
    await audit(client, { actorUserId: actor.user_id || null, action: "appraisal.reward", moduleKey: events.MODULE, entityRef: ref(id), after: { ...earning, ...(own ? { own_record: true } : {}) } });
    return { ...earning, pay_month: payMonth };
  },

  /** Take a reward back while no validated payroll has paid it. */
  async withdrawReward(client, { id, actor = {} }) {
    const a = await repo.findById(client, id);
    if (!a) throw new AppError("NOT_FOUND", "Appraisal not found", 404);
    const taken = await earningRepo.withdrawPending(client, ref(id));
    if (!taken) {
      const left = (await earningRepo.bySourceRefs(client, [ref(id)]))[ref(id)];
      if (left) throw new AppError("REWARD_LOCKED", "This reward was already paid in a validated payroll run and can't be changed", 409);
      throw new AppError("NOT_FOUND", "There is no reward to withdraw on this rating", 404);
    }
    await emitEvent(client, { eventTypeKey: events.UPDATED, moduleKey: events.MODULE, entityRef: ref(id), actorUserId: actor.user_id || null });
    await audit(client, { actorUserId: actor.user_id || null, action: "appraisal.reward_withdrawn", moduleKey: events.MODULE, entityRef: ref(id), before: taken });
    return { withdrawn: true, appraisal_id: id };
  },

  async create(client, { data, actor = {} }) {
    if (data.employee_id) await employeeService.assertActive(client, data.employee_id);
    const payload = { ...data };
    // Auto-score from the KPI target when a rating isn't provided.
    if ((payload.rating === undefined || payload.rating === null) && payload.kpi_target_id && payload.actual_value !== undefined) {
      const target = await repo.getTarget(client, payload.kpi_target_id);
      if (target) {
        const computed = computeRating(payload.actual_value, target.target_value);
        if (computed !== null) payload.rating = computed;
      }
    }
    if (actor.user_id) payload.rated_by = actor.user_id;
    const row = await repo.insert(client, payload);
    await emitEvent(client, { eventTypeKey: events.CREATED, moduleKey: events.MODULE, entityRef: ref(row.appraisal_id), actorUserId: actor.user_id || null });
    await audit(client, { actorUserId: actor.user_id || null, action: events.CREATED, moduleKey: events.MODULE, entityRef: ref(row.appraisal_id), after: row });
    return row;
  },

  async update(client, { id, patch, actor = {} }) {
    const before = await repo.findById(client, id);
    if (!before) return null;
    // A line of a round is rated on its review, which holds the rules (whose it
    // is, whether it is still a draft, the reason for differing).
    if (before.appraisal_cycle_id && ["rating", "actual_value"].some((k) => patch[k] !== undefined)) {
      throw new AppError("RATE_ON_REVIEW", "This KPI belongs to an appraisal round. Rate it on the person's review", 422);
    }
    const row = await repo.update(client, id, patch);
    await emitEvent(client, { eventTypeKey: events.UPDATED, moduleKey: events.MODULE, entityRef: ref(id), actorUserId: actor.user_id || null });
    await audit(client, { actorUserId: actor.user_id || null, action: events.UPDATED, moduleKey: events.MODULE, entityRef: ref(id), before, after: row });
    return row;
  },

  async archive(client, { id, actor = {} }) {
    const before = await repo.findById(client, id);
    if (!before) return null;
    await client.query("INSERT INTO soft_delete (entity_ref, payload_json, deleted_by) VALUES ($1,$2,$3)", [ref(id), before, actor.user_id || null]);
    await emitEvent(client, { eventTypeKey: events.ARCHIVED, moduleKey: events.MODULE, entityRef: ref(id), actorUserId: actor.user_id || null });
    await audit(client, { actorUserId: actor.user_id || null, action: events.ARCHIVED, moduleKey: events.MODULE, entityRef: ref(id), before });
    return { archived: true, appraisal_id: id };
  },
};
