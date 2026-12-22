/**
 * AI action manifest (AI_ARCHITECTURE §2) for HR sanctions (MOD-71).
 *
 * A sanction is a disciplinary decision, so the assistant should be able to
 * report on them and to draft one for confirmation, never to apply one unseen.
 * Every write here is confirm-gated, like all of them, which is the point.
 *
 * A Suspension or Dismissal drafted here WAITS for an approver unless the CEO
 * is the one asking: the AI path carries no MOD-71 approve grant, only the
 * CEO flag (hr_sanction.service canApprove).
 * Approving and declining are the approver's own writes, gated on `approve`.
 * No fines: money from pay goes through payroll deductions (owner, 4 Dec 2026).
 */
"use strict";

const service = require("./hr_sanction.service");
const validator = require("./hr_sanction.validator");

const MOD = "MOD-71";

module.exports = {
  entity: "hr_sanction",
  module_key: MOD,
  screens: [],

  reads: [
    { key: "list_hr_sanctions", service: service.list, permission: { module: MOD, action: "view" }, describe: "List HR sanctions (filter by employee_id or status: PROPOSED is a warning Praxis prepared for HR to decide, then PENDING_APPROVAL, ACTIVE, ENDED, LIFTED, REJECTED, DROPPED)." },
    { key: "get_hr_sanction", service: service.get, permission: { module: MOD, action: "view" }, describe: "Get one HR sanction by id, with the query it followed, or the lateness queries behind a warning Praxis prepared." },
  ],

  writes: [
    {
      key: "create_hr_sanction",
      service: (c, p, actor) => service.create(c, { data: p, actor }),
      schema: validator.schemas.create,
      permission: { module: MOD, action: "create" },
      confirm: true,
      describe: "Record a sanction against an employee (WARNING, REPRIMAND, SUSPENSION, DEMOTION or DISMISSAL), optionally citing the HR query it followed, which closes that query. A SUSPENSION needs an end_date. A SUSPENSION or DISMISSAL waits for the CEO's approval unless the CEO records it. While the employee can still answer the query, early_reason must say why it cannot wait.",
    },
    {
      key: "issue_prepared_warning",
      service: (c, p, actor) => (({ hr_sanction_id, ...data }) => service.issue(c, { id: hr_sanction_id, data, actor }))(p),
      schema: validator.schemas.aiIssue,
      permission: { module: MOD, action: "create" },
      confirm: true,
      describe: "Issue a warning Praxis prepared after repeated lateness (status PROPOSED), by id: as it is, or with another type, reason or dates. The employee is told.",
    },
    {
      key: "drop_prepared_warning",
      service: (c, p, actor) => service.drop(c, { id: p.hr_sanction_id, note: p.note, actor }),
      schema: validator.schemas.aiDrop,
      permission: { module: MOD, action: "create" },
      confirm: true,
      describe: "Drop a warning Praxis prepared after repeated lateness (status PROPOSED), by id, with a note saying why. The employee never sees it.",
    },
    {
      key: "update_hr_sanction",
      service: (c, p, actor) => (({ hr_sanction_id, ...patch }) => service.update(c, { id: hr_sanction_id, patch, actor }))(p),
      schema: validator.schemas.aiUpdate,
      permission: { module: MOD, action: "edit" },
      confirm: true,
      describe: "Amend a sanction by id (reason, effective or end date). Its type cannot change.",
    },
    {
      key: "lift_hr_sanction",
      service: (c, p, actor) => service.lift(c, { id: p.hr_sanction_id, actor }),
      schema: validator.schemas.aiLift,
      permission: { module: MOD, action: "edit" },
      confirm: true,
      describe: "Lift a sanction by id, ending it early.",
    },
    {
      key: "approve_hr_sanction",
      service: (c, p, actor) => service.approve(c, { id: p.hr_sanction_id, note: p.note, actor }),
      schema: validator.schemas.aiDecide,
      permission: { module: MOD, action: "approve" },
      confirm: true,
      describe: "Approve a Suspension or Dismissal that is waiting for approval, by id, so it takes effect. Optional note.",
    },
    {
      key: "reject_hr_sanction",
      service: (c, p, actor) => service.reject(c, { id: p.hr_sanction_id, note: p.note, actor }),
      schema: validator.schemas.aiDecide,
      permission: { module: MOD, action: "approve" },
      confirm: true,
      describe: "Decline a Suspension or Dismissal that is waiting for approval, by id, with a note saying why. The query it followed opens again for HR to decide.",
    },
  ],
};
