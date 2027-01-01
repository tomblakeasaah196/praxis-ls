/**
 * Business logic for the event/workflow admin surface. Every write emits an
 * event + writes the immutable audit trail, same contract as makeService()'s
 * generic path (this module is hand-written rather than generic because it
 * spans four related tables, not one).
 */
"use strict";

const { emitEvent, audit } = require("../../shared/events/emit");
const { AppError } = require("../../utils/errors");
const repo = require("./workflow.repo");
const events = require("./workflow.events");

const M = events.MODULE;

const executor = require("../../services/workflow/executor");
const onApproved = require("../../services/workflow/on-approved");
const { withoutChain } = require("../../services/workflow/without-chain");
const approverSigns = require("../vault/document_signature/approver-signs");
const { atomically } = require("../../shared/db/tx");
const { logger } = require("../../config/logger");
const { ROLE_DECIDES } = require("./approval-permission");

/** Who changed a chain, for its history. */
const by = (actor = {}) => ({
  changedBy: actor.user_id || null,
  changedByName: actor.full_name || actor.display_name || actor.email || null,
});

/**
 * The steps of a chain that only the CEO could answer (owner decision D4,
 * 15/12/2026): a role step whose role has no `approve` on the event's module
 * (outside ROLE_DECIDES), or a step requiring an authority no active person
 * holds. Returned in words so the Audit Log line reads without a lookup.
 */
async function undecidableSteps(client, workflowId, steps) {
  const moduleKey = await repo.moduleOfWorkflow(client, workflowId);
  const deciders = await repo.approvingRoles(client);
  const held = await repo.capabilitiesHeld(client);
  const can = new Set([...deciders.ceo, ...(deciders.byModule.get(String(moduleKey)) || [])]);
  const out = [];
  for (const st of steps) {
    if (st.approver_kind === "LINE_MANAGER") continue;
    if (st.role_id && !ROLE_DECIDES.has(String(moduleKey)) && !can.has(String(st.role_id))) {
      out.push({ step_seq: st.step_seq, role_id: st.role_id, reason: "role has no approve on " + moduleKey });
    }
    if (st.capability_code && !held.includes(st.capability_code)) {
      out.push({ step_seq: st.step_seq, capability_code: st.capability_code, reason: "nobody holds " + st.capability_code });
    }
  }
  return out;
}

/**
 * TEST runs the chains LIVE runs (WF-07). A change saved in LIVE is copied to
 * TEST straight after, by the same function the migration and a TEST reset
 * use. Best effort and after the LIVE commit: a TEST copy that fails must not
 * undo the change in LIVE, and the next save or reset copies it again.
 * A change made IN TEST stays in TEST, which is what TEST is for.
 */
async function mirrorToTest(client, workflowId = null) {
  try {
    const { rows } = await client.query("SELECT current_schema() AS s");
    if (!rows[0] || rows[0].s !== "live") return false;
    await client.query("SELECT live.copy_live_approval_chains($1::uuid)", [workflowId]);
    return true;
  } catch (err) {
    // TEST keeps its previous copy; the next LIVE save or a TEST reset copies it again.
    logger.warn({ err, workflowId }, "[workflow] could not copy the chain to TEST");
    return false;
  }
}

async function record(client, { key, ref, actor, before = null, after = null }) {
  await emitEvent(client, { eventTypeKey: key, moduleKey: M, entityRef: ref, actorUserId: actor.user_id });
  await audit(client, { actorUserId: actor.user_id, action: key, moduleKey: M, entityRef: ref, before, after });
}

module.exports = {
  undecidableSteps,
  // ---- event_type registration ----
  listEventTypes: (client, q) => repo.listEventTypes(client, q),

  async registerEventType(client, { data, actor }) {
    const row = await repo.registerEventType(client, data);
    await emitEvent(client, {
      eventTypeKey: events.EVENT_TYPE_REGISTERED,
      moduleKey: M,
      entityRef: `event_type:${row.event_type_id}`,
      actorUserId: actor.user_id,
    });
    await audit(client, {
      actorUserId: actor.user_id,
      action: events.EVENT_TYPE_REGISTERED,
      moduleKey: M,
      entityRef: `event_type:${row.event_type_id}`,
      after: row,
    });
    return row;
  },

  // ---- workflow ----
  listWorkflows: (client, q) => repo.listWorkflows(client, q),

  async getWorkflow(client, id) {
    const workflow = await repo.getWorkflow(client, id);
    if (!workflow) return null;
    workflow.steps = await repo.listSteps(client, id);
    return workflow;
  },

  /**
   * Every approvable event with its chain: the Approval Chains screen.
   *
   * Each chain also says who can actually decide it (owner decision D4,
   * 15/12/2026: whoever may edit chains keeps editing them, and the screen
   * warns, in words, before a step is saved that nobody can answer):
   *   decider_role_ids  the roles that decide a ROLE step on this event: the
   *                     CEO and every role with `approve` on the event's
   *                     module; null when the step's own role decides
   *                     (ROLE_DECIDES), so every role does;
   *   capabilities_held the authorities (VALIDATOR, APPROVER) at least one
   *                     person holds, since a step that requires one nobody
   *                     holds waits for the CEO.
   * A line manager step always has its decider, so it needs neither.
   *
   * `without_chain` says what becomes of the record while the chain is missing,
   * empty or off (`no_chain`) and once it needs no approval (`not_needed`), so
   * the screen never promises more than the record's own code does (ACC-13).
   */
  async approvalChains(client) {
    const chains = await repo.approvalChains(client);
    const deciders = await repo.approvingRoles(client);
    const held = await repo.capabilitiesHeld(client);
    for (const c of chains) {
      c.decider_role_ids = ROLE_DECIDES.has(String(c.module_key))
        ? null
        : [...new Set([...deciders.ceo, ...(deciders.byModule.get(String(c.module_key)) || [])])];
      c.capabilities_held = held;
      // As a key, so `check-response-contract` can see that the API sends it.
      Object.assign(c, { without_chain: withoutChain(c.event_type_key) });
    }
    return chains;
  },

  /** The saved versions of one chain, newest first (WF-08). */
  listVersions: (client, workflowId) => repo.listVersions(client, workflowId),

  /**
   * Switch an event between "follows its chain" and "no approval needed"
   * (WF-09). Switching approval off also stops the chain it had, so nothing
   * starts on it; switching it back on leaves the chain off until someone
   * turns it on, after looking at it.
   */
  async setApprovalNeeded(client, { key, needed, actor }) {
    const out = await atomically(client, async () => {
      const before = await repo.getEventTypeByKey(client, key);
      if (!before || !before.is_approvable) throw new AppError("NOT_FOUND", "No approvable event with that key", 404);
      const row = await repo.setApprovalNeeded(client, key, needed === true);
      const stopped = [];
      if (needed !== true) {
        for (const w of await repo.activeWorkflowsFor(client, before.event_type_id)) {
          await repo.updateWorkflow(client, w.workflow_id, { is_active: false });
          await repo.writeVersion(client, w.workflow_id, { note: "Turned off: this event needs no approval.", ...by(actor) });
          stopped.push(w.workflow_id);
        }
      }
      await record(client, {
        key: events.APPROVAL_NEEDED_SET, ref: `event_type:${before.event_type_id}`, actor,
        before: { approval_needed: before.approval_needed }, after: { approval_needed: row.approval_needed, stopped },
      });
      return { ...row, stopped };
    });
    // The event's own flag travels with the full copy; the chains it stopped, one by one.
    for (const id of out.stopped) await mirrorToTest(client, id);
    if (!out.stopped.length) {
      try {
        const { rows } = await client.query("SELECT current_schema() AS s");
        if (rows[0] && rows[0].s === "live") {
          await client.query(
            "UPDATE sandbox.event_type SET approval_needed = $2 WHERE key = $1",
            [key, out.approval_needed],
          );
        }
      } catch (err) {
        // TEST keeps the old flag until the next TEST reset copies LIVE again.
        logger.warn({ err, key }, "[workflow] could not copy the approval switch to TEST");
      }
    }
    return out;
  },

  /**
   * Save a chain's steps as one list, in the order given (WF-02, WF-03, WF-04).
   *
   * This is what the chain window's Save does: the person reorders, edits,
   * adds and removes, and the whole list is written at once, renumbered 1..n,
   * so there is never a gap or two steps on one number. A step that keeps its
   * `workflow_step_id` is updated in place, so an approval open on it carries
   * on; a step left out is retired if an approval used it and deleted if not.
   * One version is written for the save, with the note the person gave.
   */
  async replaceSteps(client, { workflowId, steps, note = null, actor }) {
    const out = await atomically(client, async () => {
      const workflow = await repo.getWorkflow(client, workflowId);
      if (!workflow || workflow.retired_at) throw new AppError("NOT_FOUND", "Workflow not found", 404);
      const current = await repo.listSteps(client, workflowId);
      const keep = new Set(steps.map((x) => x.workflow_step_id).filter(Boolean));
      for (const id of keep) {
        if (!current.some((c) => c.workflow_step_id === id)) {
          throw new AppError("UNKNOWN_STEP", "A step in the list is not part of this chain", 422);
        }
      }
      // Removed first: a retired step keeps its number, out of the live index.
      for (const c of current) {
        if (!keep.has(c.workflow_step_id)) await repo.removeStep(client, workflowId, c.workflow_step_id);
      }
      await repo.parkSteps(client, workflowId);
      const written = [];
      for (const [i, step] of steps.entries()) {
        const data = { ...step, step_seq: i + 1 };
        written.push(step.workflow_step_id
          ? await repo.updateStep(client, step.workflow_step_id, data)
          : await repo.addStep(client, { ...data, workflow_id: workflowId }));
      }
      const version = await repo.writeVersion(client, workflowId, { note, ...by(actor) });
      // D4: saved all the same, and the record says which steps nobody can answer.
      const warnings = await undecidableSteps(client, workflowId, written);
      await record(client, {
        key: events.STEPS_SAVED, ref: `workflow:${workflowId}`, actor,
        before: { steps: current },
        after: { steps: written, version_no: version && version.version_no, ...(warnings.length ? { warnings } : {}) },
      });
      return { ...workflow, steps: written, version, warnings };
    });
    await mirrorToTest(client, workflowId);
    return out;
  },

  async createWorkflow(client, { data, actor }) {
    const et = await repo.getEventTypeByKey(client, data.event_type_key);
    if (!et) throw new AppError("UNKNOWN_EVENT_TYPE", `No event type '${data.event_type_key}'`, 400);
    if (!et.is_approvable) {
      throw new AppError(
        "NOT_APPROVABLE",
        `Event type '${et.key}' is not approvable: a workflow can only bind to an approvable event`,
        400,
      );
    }
    const row = await repo.createWorkflow(client, { event_type_id: et.event_type_id, name: data.name });
    await repo.writeVersion(client, row.workflow_id, { note: "Created.", ...by(actor) });
    // A chain made for an event says that event needs approval (WF-09).
    if (et.approval_needed !== true) await repo.setApprovalNeeded(client, et.key, true);
    await emitEvent(client, {
      eventTypeKey: events.WORKFLOW_CREATED,
      moduleKey: M,
      entityRef: `workflow:${row.workflow_id}`,
      actorUserId: actor.user_id,
    });
    await audit(client, {
      actorUserId: actor.user_id,
      action: events.WORKFLOW_CREATED,
      moduleKey: M,
      entityRef: `workflow:${row.workflow_id}`,
      after: row,
    });
    await mirrorToTest(client, row.workflow_id);
    return row;
  },

  async updateWorkflow(client, { id, patch, actor }) {
    const before = await repo.getWorkflow(client, id);
    if (!before) return null;
    // Only name / is_active are editable here (event_type binding is fixed once set).
    const clean = {};
    if (patch.name !== undefined) clean.name = patch.name;
    if (patch.is_active !== undefined) clean.is_active = patch.is_active === true;
    const row = Object.keys(clean).length ? await repo.updateWorkflow(client, id, clean) : before;
    if (Object.keys(clean).length) {
      const said = clean.is_active === true && !before.is_active ? "Turned on."
        : clean.is_active === false && before.is_active ? "Turned off."
          : "Renamed.";
      await repo.writeVersion(client, id, { note: patch.change_note || said, ...by(actor) });
    }
    await emitEvent(client, {
      eventTypeKey: events.WORKFLOW_UPDATED,
      moduleKey: M,
      entityRef: `workflow:${id}`,
      actorUserId: actor.user_id,
    });
    await audit(client, {
      actorUserId: actor.user_id,
      action: events.WORKFLOW_UPDATED,
      moduleKey: M,
      entityRef: `workflow:${id}`,
      before,
      after: row,
    });
    await mirrorToTest(client, id);
    return row;
  },

  // ---- steps ----
  listSteps: (client, workflowId) => repo.listSteps(client, workflowId),

  /**
   * Add one step. Inserting at a number already used moves that step and the
   * ones after it down one, rather than refusing (WF-04); a number past the end
   * lands at the end. No number at all means "last".
   */
  async addStep(client, { workflowId, data, actor }) {
    const row = await atomically(client, async () => {
      const workflow = await repo.getWorkflow(client, workflowId);
      if (!workflow || workflow.retired_at) throw new AppError("NOT_FOUND", "Workflow not found", 404);
      const live = await repo.listSteps(client, workflowId);
      const seq = Math.min(Math.max(Number(data.step_seq) || live.length + 1, 1), live.length + 1);
      if (seq <= live.length) await repo.shiftFrom(client, workflowId, seq);
      const added = await repo.addStep(client, { ...data, step_seq: seq, workflow_id: workflowId });
      await repo.writeVersion(client, workflowId, { note: data.change_note || `Step ${seq} added.`, ...by(actor) });
      return added;
    });
    await emitEvent(client, {
      eventTypeKey: events.STEP_ADDED,
      moduleKey: M,
      entityRef: `workflow_step:${row.workflow_step_id}`,
      actorUserId: actor.user_id,
    });
    await audit(client, {
      actorUserId: actor.user_id,
      action: events.STEP_ADDED,
      moduleKey: M,
      entityRef: `workflow_step:${row.workflow_step_id}`,
      after: row,
    });
    await mirrorToTest(client, workflowId);
    return row;
  },

  /** Remove one step; the ones after it move up, so no gap is left (WF-03). */
  async removeStep(client, { workflowId, stepId, actor }) {
    const removed = await atomically(client, async () => {
      const gone = await repo.removeStep(client, workflowId, stepId);
      if (!gone) return null;
      await repo.renumber(client, workflowId);
      await repo.writeVersion(client, workflowId, { note: "A step was removed.", ...by(actor) });
      return gone;
    });
    if (!removed) return null;
    await emitEvent(client, {
      eventTypeKey: events.STEP_REMOVED,
      moduleKey: M,
      entityRef: `workflow_step:${stepId}`,
      actorUserId: actor.user_id,
    });
    await audit(client, {
      actorUserId: actor.user_id,
      action: events.STEP_REMOVED,
      moduleKey: M,
      entityRef: `workflow_step:${stepId}`,
    });
    await mirrorToTest(client, workflowId);
    return removed;
  },

  // ---- approvals (read-only runtime) ----
  // `viewer` narrows the queue to what the caller can act on (W12). Optional —
  // omitting it returns the unfiltered administrative view.
  listApprovals: (client, q, viewer = null) => repo.listApprovals(client, q, viewer),
  //
  // `proof` is the approver's confirmation (signing-proof.fromRequest) and
  // `marks` their own My Signature, for a record its last approver signs by
  // approving it. Both come from the signed-in request, never from the AI.
  actApproval: async (client, { proof = null, marks = null, ...opts }) => {
    const run = async () => {
      let signing = null;
      const result = await executor.act(client, {
        ...opts,
        beforeCleared: async (entityRef) => {
          const asked = { actor: opts.actor || {}, proof };
          const settled = await onApproved.confirmLast(client, entityRef, asked);
          signing = settled ? { settled, marks } : await approverSigns.confirm(client, entityRef, { ...asked, marks });
        },
      });
      if (result.completed && result.entityRef) {
        result.dispatch = result.approved
          ? await onApproved.dispatch(client, result.entityRef, opts.actor || {}, { signing })
          : await onApproved.dispatchReject(client, result.entityRef, opts.actor || {});
        // A paper that signs nothing by itself is signed once it is approved.
        const signed = result.approved ? await approverSigns.seal(client, result.entityRef, { actor: opts.actor || {}, signing }) : undefined;
        if (signed !== undefined) result.dispatch = { ...result.dispatch, result: { ...result.dispatch.result, signed } };
      }
      return result;
    };
    // A record whose handler is transaction-safe (on-approved isAtomic, the
    // master-data changes of D1) is decided and applied together: a change
    // that can no longer apply leaves its task waiting, not APPROVED with
    // nothing applied. Every other handler keeps its own transactions.
    const probe = await client.query("SELECT entity_ref FROM approval_task WHERE approval_task_id = $1", [opts.approvalTaskId]);
    const ref = probe && probe.rows && probe.rows[0] ? probe.rows[0].entity_ref : null;
    return ref && onApproved.isAtomic(ref) ? atomically(client, run) : run();
  },
};
