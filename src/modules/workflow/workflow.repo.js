/**
 * Data access for the Universal Event Engine admin surface. Spans four tables
 * (all migrations/tenant/0120_events_workflow.sql):
 *   event_type    — the registry of emittable events (registration endpoint)
 *   workflow      — a validate/approve chain bound to an approvable event_type
 *   workflow_step — the ordered steps of that chain
 *   approval_task — runtime instances (read-only here; created by the emit path
 *                   when Phase 1/2 business flows start raising approvals)
 * No ORM — parameterised query helpers, same convention as every other repo.
 */
"use strict";

/** The most open approvals the queue returns in one read: every one, in practice. */
const PENDING_QUEUE_MAX = 2000;

const { insertOne, updateOne, getById, page } = require("../../shared/db/query-helpers");
const { asSystem } = require("../../shared/db/viewer");
const { asRead } = require("../../shared/db/wall-words");
const { IN_APPROVALS: newVersion } = require("../costing/costing/costing.version.repo");
const { REQUESTER_JOIN } = require("./approval-facts");

/** The columns a step is written with; approver_kind decides who answers it. */
function stepRow(data) {
  const lineManager = data.approver_kind === "LINE_MANAGER";
  const row = {
    step_kind: data.step_kind,
    approver_kind: lineManager ? "LINE_MANAGER" : "ROLE",
    // A line-manager step names a person at run time, never a role.
    role_id: lineManager ? null : data.role_id || null,
    capability_code: data.capability_code || null,
    scope_id: data.scope_id || null,
    min_amount_xaf: data.min_amount_xaf ?? null,
    max_amount_xaf: data.max_amount_xaf ?? null,
  };
  if (data.workflow_id) row.workflow_id = data.workflow_id;
  if (data.step_seq !== undefined && data.step_seq !== null) row.step_seq = data.step_seq;
  return row;
}

/**
 * What keeps, of the approvals (`approval_task at`), those this person could
 * answer. One rule, read by the queue, by its count on the home page and by a
 * record's own page, so none of them can offer what another does not.
 *
 *   · roleIds     a task assigned to a role the caller does not hold is not
 *                 theirs. Tasks with NO assigned role stay visible: an
 *                 unassigned step is open to anyone, which is every step
 *                 built through the designer before it grew a role picker,
 *                 so excluding them would empty the inbox on real data.
 *   · moduleKeys  modules the caller holds `approve` on, matching the
 *                 per-task gate on the act route (0488 / W3). Tasks with a
 *                 null module_key stay visible for the same reason the
 *                 permission check falls back rather than denying.
 *   · isCeo       sees everything, consistent with the RBAC bypass.
 *
 * Returns the conditions and pushes what they bind onto `params`. Nobody named
 * (the administrator's overview, a background read) is not narrowed.
 */
function answerable(viewer, params) {
  const wh = [];
  if (!viewer || viewer.isCeo === true) return wh;
  const bind = (value) => `$${params.push(value)}`;
  // A step for one named person (a line manager) is theirs alone (WF-01).
  const me = viewer.userId ? bind(viewer.userId) : null;
  if (me) wh.push(`(at.assigned_user_id IS NULL OR at.assigned_user_id = ${me}::uuid)`);

  const roles = bind(Array.isArray(viewer.roleIds) ? viewer.roleIds : []);
  wh.push(`(at.assigned_user_id IS NOT NULL OR at.assigned_role_id IS NULL OR at.assigned_role_id = ANY(${roles}::uuid[]))`);

  const modules = bind(Array.isArray(viewer.moduleKeys) ? viewer.moduleKeys : []);
  // A decision taken with another grant (decide_action, decisions.js) is
  // shown to holders of that grant: "<module>:<action>".
  const grants = bind(Array.isArray(viewer.grants) ? viewer.grants : []);
  // ...and one given to the viewer by name is theirs whatever their grants,
  // exactly as Awaiting Me has it: the two lists are the same work.
  const mine = me ? `at.assigned_user_id = ${me}::uuid OR ` : "";
  // A master-data change is decided by the role its chain names (D1,
  // approval-permission ROLE_DECIDES), with or without the approve grant.
  const decidedByRole = bind([...require("./approval-permission").ROLE_DECIDES]);
  const byRole = `(at.workflow_id IS NOT NULL AND at.assigned_role_id = ANY(${roles}::uuid[]) AND at.module_key = ANY(${decidedByRole}::citext[])) OR `;
  wh.push(
    `(${mine}${byRole}at.module_key IS NULL
          OR (at.decide_action IS NULL AND at.module_key = ANY(${modules}::citext[]))
          OR (at.decide_action IS NOT NULL AND (at.module_key::text || ':' || at.decide_action) = ANY(${grants}::text[])))`,
  );
  return wh;
}

module.exports = {
  // ---- event_type (registration) ----
  async listEventTypes(client, q = {}) {
    const { limit, offset } = page(q);
    const { rows } = await client.query(
      `SELECT * FROM event_type ORDER BY module_key, key LIMIT $1 OFFSET $2`,
      [limit, offset],
    );
    return rows;
  },
  getEventTypeByKey(client, key) {
    return client
      .query(`SELECT * FROM event_type WHERE key = $1`, [key])
      .then((r) => r.rows[0] || null);
  },
  registerEventType(client, data) {
    // key is UNIQUE — ON CONFLICT keeps registration idempotent (re-registering
    // an existing key updates its descriptive fields rather than 500-ing).
    return client
      .query(
        `INSERT INTO event_type (key, module_key, name, description, is_security_critical, is_approvable)
         VALUES ($1,$2,$3,$4,$5,$6)
         ON CONFLICT (key) DO UPDATE SET
           module_key = EXCLUDED.module_key,
           name = EXCLUDED.name,
           description = EXCLUDED.description,
           is_security_critical = EXCLUDED.is_security_critical,
           is_approvable = EXCLUDED.is_approvable
         RETURNING *`,
        [
          data.key,
          data.module_key,
          data.name,
          data.description || null,
          data.is_security_critical === true,
          data.is_approvable === true,
        ],
      )
      .then((r) => r.rows[0]);
  },

  // ---- workflow ----
  async listWorkflows(client, q = {}) {
    const { limit, offset } = page(q);
    // `step_count` is the real number of live steps: the screen's Steps column
    // read a field nobody sent and showed a dash for every chain (WF-04).
    const { rows } = await client.query(
      `SELECT w.*, et.key AS event_type_key,
              (SELECT count(*)::int FROM workflow_step ws
                WHERE ws.workflow_id = w.workflow_id AND ws.retired_at IS NULL) AS step_count
         FROM workflow w
         JOIN event_type et ON et.event_type_id = w.event_type_id
        WHERE w.retired_at IS NULL
        ORDER BY w.created_at DESC LIMIT $1 OFFSET $2`,
      [limit, offset],
    );
    return rows;
  },

  /**
   * Every approvable event, with the chain it runs (WF-08, WF-09): the active
   * one, else the newest kept one, with its steps in order. An event with no
   * chain still appears, so nothing approvable is invisible.
   */
  async approvalChains(client) {
    const { rows } = await client.query(
      `SELECT et.event_type_id, et.key AS event_type_key, et.module_key, et.name AS event_name,
              et.description AS event_description, et.approval_needed,
              w.workflow_id, w.name, w.is_active, w.updated_at,
              COALESCE(st.steps, '[]'::json) AS steps,
              COALESCE(json_array_length(st.steps), 0) AS step_count,
              (SELECT max(v.version_no) FROM workflow_version v WHERE v.workflow_id = w.workflow_id) AS version_no,
              (SELECT count(*)::int FROM approval_task t
                WHERE t.workflow_id = w.workflow_id AND t.status = 'PENDING') AS pending_count
         FROM event_type et
         LEFT JOIN LATERAL (
              SELECT * FROM workflow w
               WHERE w.event_type_id = et.event_type_id AND w.retired_at IS NULL
               ORDER BY w.is_active DESC, w.updated_at DESC
               LIMIT 1) w ON true
         LEFT JOIN LATERAL (
              SELECT json_agg(json_build_object(
                       'workflow_step_id', ws.workflow_step_id, 'step_seq', ws.step_seq,
                       'step_kind', ws.step_kind, 'approver_kind', ws.approver_kind,
                       'role_id', ws.role_id, 'scope_id', ws.scope_id,
                       'capability_code', ws.capability_code,
                       'min_amount_xaf', ws.min_amount_xaf, 'max_amount_xaf', ws.max_amount_xaf)
                     ORDER BY ws.step_seq) AS steps
                FROM workflow_step ws
               WHERE ws.workflow_id = w.workflow_id AND ws.retired_at IS NULL) st ON true
        WHERE et.is_approvable
        ORDER BY et.module_key, et.key`,
    );
    return rows;
  },

  /** The module of the event a chain runs on. */
  async moduleOfWorkflow(client, workflowId) {
    const { rows } = await client.query(
      `SELECT et.module_key FROM workflow w JOIN event_type et ON et.event_type_id = w.event_type_id
        WHERE w.workflow_id = $1`,
      [workflowId],
    );
    return rows[0] ? rows[0].module_key : null;
  },

  /** Who can decide a ROLE step: the CEO role(s), and per module the roles with `approve`. */
  /**
   * Roles, grants and authorities are identity, and identity is always LIVE:
   * TEST's chains are copied from LIVE and name LIVE's role ids, so reading
   * TEST's own copy of these tables warned that even the CEO could not decide
   * (Control audit A-11, 15/12/2026). Read `live.` whichever schema the
   * request is in, as smartcomm and the org chart already do.
   */
  async approvingRoles(client) {
    const { rows } = await client.query(
      `SELECT p.module_key, p.role_id::text AS role_id
         FROM live.permission p JOIN live.role r ON r.role_id = p.role_id
        WHERE p.can_approve AND r.personal_user_id IS NULL`,
    );
    const ceo = await client.query(`SELECT role_id::text AS role_id FROM live.role WHERE code = 'CEO'`);
    const byModule = new Map();
    for (const r of rows) {
      if (!byModule.has(r.module_key)) byModule.set(r.module_key, []);
      byModule.get(r.module_key).push(r.role_id);
    }
    return { ceo: ceo.rows.map((r) => r.role_id), byModule };
  },

  /** The authorities (VALIDATOR, APPROVER) at least one active person holds. */
  async capabilitiesHeld(client) {
    const { rows } = await asSystem(client, () => client.query(
      `SELECT DISTINCT c.code
         FROM live.user_capability uc
         JOIN live.capability c ON c.capability_id = uc.capability_id
         JOIN live.app_user u ON u.user_id = uc.user_id
        WHERE u.status = 'ACTIVE'
        ORDER BY c.code`,
    ));
    return rows.map((r) => r.code);
  },

  async setApprovalNeeded(client, key, needed) {
    const { rows } = await client.query(
      `UPDATE event_type SET approval_needed = $2 WHERE key = $1 AND is_approvable RETURNING *`,
      [key, needed],
    );
    return rows[0] || null;
  },

  /** Active chains on one event, for switching approval off. */
  async activeWorkflowsFor(client, eventTypeId) {
    const { rows } = await client.query(
      `SELECT * FROM workflow WHERE event_type_id = $1 AND is_active AND retired_at IS NULL`,
      [eventTypeId],
    );
    return rows;
  },

  // ---- workflow_version (WF-08 history) ----
  async listVersions(client, workflowId) {
    const { rows } = await client.query(
      `SELECT * FROM workflow_version WHERE workflow_id = $1 ORDER BY version_no DESC`,
      [workflowId],
    );
    return asRead(client, rows, ["changed_by_name", "change_note"]);
  },
  async writeVersion(client, workflowId, { note = null, changedBy = null, changedByName = null } = {}) {
    const { rows } = await client.query(
      `INSERT INTO workflow_version (workflow_id, version_no, snapshot, change_note, changed_by, changed_by_name)
       SELECT w.workflow_id,
              COALESCE((SELECT max(version_no) FROM workflow_version WHERE workflow_id = w.workflow_id), 0) + 1,
              jsonb_build_object(
                'name', w.name, 'is_active', w.is_active,
                'steps', COALESCE((
                  SELECT jsonb_agg(jsonb_build_object(
                           'step_seq', ws.step_seq, 'step_kind', ws.step_kind,
                           'approver_kind', ws.approver_kind, 'role_id', ws.role_id,
                           'scope_id', ws.scope_id, 'capability_code', ws.capability_code,
                           'min_amount_xaf', ws.min_amount_xaf, 'max_amount_xaf', ws.max_amount_xaf)
                         ORDER BY ws.step_seq)
                    FROM workflow_step ws
                   WHERE ws.workflow_id = w.workflow_id AND ws.retired_at IS NULL), '[]'::jsonb)),
              $2, $3, $4
         FROM workflow w WHERE w.workflow_id = $1
       RETURNING *`,
      [workflowId, note, changedBy, changedByName],
    );
    return rows[0] || null;
  },
  getWorkflow(client, id) {
    return getById(client, "workflow", "workflow_id", id);
  },
  createWorkflow(client, data) {
    return insertOne(client, "workflow", {
      event_type_id: data.event_type_id,
      name: data.name,
    });
  },
  updateWorkflow(client, id, patch) {
    return updateOne(client, "workflow", "workflow_id", id, patch);
  },

  // ---- workflow_step ----
  async listSteps(client, workflowId) {
    const { rows } = await client.query(
      `SELECT * FROM workflow_step WHERE workflow_id = $1 AND retired_at IS NULL ORDER BY step_seq ASC`,
      [workflowId],
    );
    return rows;
  },
  addStep(client, data) {
    return insertOne(client, "workflow_step", stepRow(data));
  },
  updateStep(client, stepId, data) {
    return updateOne(client, "workflow_step", "workflow_step_id", stepId, stepRow(data));
  },
  /** Open a gap at `seq`: every live step at or after it moves down one (WF-04). */
  async shiftFrom(client, workflowId, seq) {
    // Two passes, so the partial unique index never sees two steps on one number.
    await client.query(
      `UPDATE workflow_step SET step_seq = -(step_seq + 1)
        WHERE workflow_id = $1 AND retired_at IS NULL AND step_seq >= $2`,
      [workflowId, seq],
    );
    await client.query(
      `UPDATE workflow_step SET step_seq = -step_seq
        WHERE workflow_id = $1 AND retired_at IS NULL AND step_seq < 0`,
      [workflowId],
    );
  },
  /** Close the gaps: live steps renumbered 1..n in their order (WF-03). */
  async renumber(client, workflowId) {
    await client.query(
      `UPDATE workflow_step SET step_seq = -step_seq WHERE workflow_id = $1 AND retired_at IS NULL`,
      [workflowId],
    );
    await client.query(
      `UPDATE workflow_step ws SET step_seq = o.n
         FROM (SELECT workflow_step_id, row_number() OVER (ORDER BY -step_seq) AS n
                 FROM workflow_step WHERE workflow_id = $1 AND retired_at IS NULL) o
        WHERE ws.workflow_step_id = o.workflow_step_id`,
      [workflowId],
    );
  },
  /** Move every live step out of the way before a whole list is written. */
  async parkSteps(client, workflowId) {
    await client.query(
      `UPDATE workflow_step SET step_seq = -step_seq - 1000 WHERE workflow_id = $1 AND retired_at IS NULL`,
      [workflowId],
    );
  },
  /**
   * Take a step out of the chain. A step an approval already ran through is
   * RETIRED, keeping its number, so that history still reads and a task open
   * on it can finish; a step nothing used is deleted.
   */
  async removeStep(client, workflowId, stepId) {
    const used = await client.query(
      `SELECT 1 FROM approval_task WHERE workflow_step_id = $1 LIMIT 1`,
      [stepId],
    );
    if (used.rows.length) {
      const { rows } = await client.query(
        `UPDATE workflow_step SET retired_at = now()
          WHERE workflow_step_id = $1 AND workflow_id = $2 AND retired_at IS NULL
          RETURNING workflow_step_id`,
        [stepId, workflowId],
      );
      return rows[0] || null;
    }
    const { rows } = await client.query(
      `DELETE FROM workflow_step WHERE workflow_step_id = $1 AND workflow_id = $2 AND retired_at IS NULL
        RETURNING workflow_step_id`,
      [stepId, workflowId],
    );
    return rows[0] || null;
  },

  // ---- approval_task (read-only runtime view) ----
  /** How many wait for this person, as a statement: the home page's figure, counted by the list's own rule. */
  pendingCount(viewer = null) {
    const params = [];
    const wh = ["at.status = 'PENDING'", ...answerable(viewer, params)];
    return { sql: `SELECT COUNT(*)::int AS awaiting FROM approval_task at WHERE ${wh.join(" AND ")}`, params };
  },

  /**
   * Is there anything this person decides? What opens Approvals to somebody who
   * holds nothing in Security & Access (APP-52): an accountant who validates
   * payment requests, a line manager who answers leave.
   *
   * It asks what comes to them, not what waits now: a page that closed itself on
   * the last answer would refuse the person who has just used it. So, without
   * looking at any state: they may approve on a register; a task was given to
   * them by name; they manage somebody and a chain asks line managers; a live
   * chain names their role where the role itself decides (ROLE_DECIDES); or a
   * decision of a kind their grant takes has been asked for (a payment proof,
   * decided with `create`).
   */
  async decides(client, viewer = null) {
    if (!viewer) return false;
    if (viewer.isCeo === true || (viewer.moduleKeys || []).length) return true;
    const { ROLE_DECIDES } = require("./approval-permission");
    const { identityPrefix } = require("../../shared/db/identity-schema");
    const idp = await identityPrefix(client);
    const live = "s.retired_at IS NULL AND w.is_active AND w.retired_at IS NULL";
    const { rows } = await client.query(
      `SELECT (
         EXISTS (SELECT 1 FROM approval_task t WHERE t.assigned_user_id = $1::uuid)
         OR (EXISTS (SELECT 1 FROM workflow_step s JOIN workflow w USING (workflow_id)
                      WHERE s.approver_kind = 'LINE_MANAGER' AND ${live})
             AND EXISTS (SELECT 1 FROM ${idp}app_user u JOIN employee e ON e.reports_to = u.employee_id
                          WHERE u.user_id = $1::uuid AND e.is_active))
         OR EXISTS (SELECT 1 FROM workflow_step s JOIN workflow w USING (workflow_id)
                      JOIN event_type et ON et.event_type_id = w.event_type_id
                     WHERE s.role_id = ANY($2::uuid[]) AND et.module_key = ANY($3::citext[]) AND ${live})
         OR EXISTS (SELECT 1 FROM approval_task t
                     WHERE t.decide_action IS NOT NULL AND (t.module_key::text || ':' || t.decide_action) = ANY($4::text[]))
       ) AS decides`,
      [viewer.userId || null, viewer.roleIds || [], [...ROLE_DECIDES], viewer.grants || []],
    );
    return Boolean(rows[0] && rows[0].decides);
  },

  /**
   * The approvals queue.
   *
   * `approval_task` is introduced in schema as "approvals waiting on me"
   * (0120_events_workflow.sql:62) but this filtered on status and nothing else,
   * so every user with MOD-67 view saw every pending task in the tenant and the
   * KPI tiles counted the lot (audit finding W12).
   *
   * `viewer` narrows it to what the caller could actually act on (`answerable`).
   *
   * Passing no `viewer` returns the unfiltered queue — that is the admin
   * overview and what the existing callers get until they opt in.
   */
  async listApprovals(client, q = {}, viewer = null) {
    const { identityPrefix } = require("../../shared/db/identity-schema");
    const idp = await identityPrefix(client);
    // The PENDING queue is every approval waiting, never the first page of it
    // (owner, 10/12/2026: "Every approval must appear on the approval list").
    // The shared page() caps at 200 for history views; a queue of open
    // decisions is bounded by the work itself, so it takes up to 2000.
    const paged = page(q);
    const pending = String(q.status || "").toUpperCase() === "PENDING";
    const limit = pending && !q.limit ? PENDING_QUEUE_MAX : paged.limit;
    const offset = paged.offset;
    const params = [limit, offset];
    const wh = [];
    if (q.status) {
      params.push(q.status);
      wh.push(`at.status = $${params.length}`);
    }
    // One approval, opened to be decided (approval-review.js).
    if (q.approval_task_id) {
      params.push(q.approval_task_id);
      wh.push(`at.approval_task_id = $${params.length}`);
    }
    if (q.entity_ref) {
      params.push(q.entity_ref);
      wh.push(`at.entity_ref = $${params.length}`);
    }
    // One record's, for its own page, or each one's of a list (pending-approval.js).
    if (Array.isArray(q.entity_refs)) {
      params.push(q.entity_refs);
      wh.push(`at.entity_ref = ANY($${params.length}::text[])`);
    }
    wh.push(...answerable(viewer, params));
    const where = wh.length ? `WHERE ${wh.join(" AND ")}` : "";
    // Decorate for a human-readable inbox: the workflow name, the current stage,
    // and (for the live HR case) a leave summary so rows don't read as raw
    // "prefix:uuid". Other entity types fall back to a humanised ref client-side.
    const { rows } = await client.query(
      `SELECT at.*,
              COALESCE(w.name, at.decision_label) AS workflow_name,
              (at.workflow_id IS NULL) AS decided_on_record,
              ws.step_kind  AS step_kind,
              ws.step_seq   AS step_seq,
              ws.approver_kind AS approver_kind,
              rq.actor_user_id AS raised_by,
              ru.full_name     AS raised_by_name,
              au.full_name     AS assigned_user_name,
              -- A master-data change names itself (D1, audit A-05):
              -- "Client · Probe SARL · Status: Draft to Active", and opens
              -- the record it changes.
              -- An account opening (15620) names the company that applied.
              -- The next version of an approved costing (15872) says it is one:
              -- the costing itself was approved already.
              COALESCE(pcr.summary, CASE WHEN ca.client_application_id IS NOT NULL
                THEN 'Account opening · ' || ca.company_name || ' · ' || ca.ref END,
                ${newVersion.subject}) AS subject,
              COALESCE(pcr.summary_fr, CASE WHEN ca.client_application_id IS NOT NULL
                THEN 'Ouverture de compte · ' || ca.company_name || ' · ' || ca.ref END,
                ${newVersion.subject_fr}) AS subject_fr,
              COALESCE(at.open_url, CASE WHEN ca.client_application_id IS NOT NULL
                THEN '/master/clients?application=' || ca.client_application_id::text END, CASE pcr.party_kind
                WHEN 'client' THEN '/master/clients?focus=' || pcr.party_id::text
                WHEN 'supplier' THEN '/master/suppliers?focus=' || pcr.party_id::text
                WHEN 'corporate_entity' THEN '/master/corporate-entities/' || pcr.party_id::text
                WHEN 'treasury_account' THEN '/master/treasury-accounts/' || pcr.party_id::text
              END) AS open_url,
              lr.kind       AS leave_kind,
              lr.starts_on  AS leave_starts,
              lr.ends_on    AS leave_ends,
              lr.days       AS leave_days,
              lvt.name      AS leave_type,
              e.full_name   AS leave_employee
         FROM approval_task at
         LEFT JOIN workflow      w  ON w.workflow_id       = at.workflow_id
         LEFT JOIN workflow_step ws ON ws.workflow_step_id = at.workflow_step_id
         LEFT JOIN party_change_request pcr ON at.entity_ref = 'party_change:' || pcr.change_request_id::text
         LEFT JOIN client_application ca ON at.entity_ref = 'client_application:' || ca.client_application_id::text
         ${newVersion.join}
         LEFT JOIN leave_request lr ON at.entity_ref = 'leave_allowance:' || lr.leave_request_id::text
         LEFT JOIN leave_type    lvt ON lvt.leave_type_id = lr.leave_type_id
         LEFT JOIN staff_seen      e  ON e.employee_id = lr.employee_id
         ${REQUESTER_JOIN}
         LEFT JOIN ${idp}person_seen ru ON ru.user_id = rq.actor_user_id
         LEFT JOIN ${idp}person_seen au ON au.user_id = at.assigned_user_id
         ${where}
        ORDER BY at.created_at DESC LIMIT $1 OFFSET $2`,
      params,
    );
    return rows;
  },
};
