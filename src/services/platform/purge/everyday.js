/**
 * The records without a number that are made while testing too (part C of the
 * purge brief of 26/12/2026): simulations, meetings and tasks, recruitment,
 * staff time, the fleet, office costs and assets, loose Library documents and
 * chat groups. Same three things per kind as papers.js: how it is found, what
 * goes with it, and what is only offered.
 *
 * With no number, a record is called by what a person knows it by. `named` is
 * that name in SQL over the record (`x`), read for the record asked for and
 * for whatever is offered with it (plan.js, rowOf: `row.of`). A row the walk
 * finds by itself has only its own columns, so `describe` always has a second
 * best.
 *
 * What refuses one of them is in everyday-rules.js.
 */
"use strict";

const { paper, kids, CLIENT, DAY, KIND } = require("./papers");
const { dmy } = require("./signals");
const { OTHER_TYPES } = require("../../../modules/vault/document_vault/document_vault.library");

const join = (sep, ...parts) => parts.filter(Boolean).join(sep) || null;
const span = (from, to) => (from && to && dmy(from) !== dmy(to) ? `${dmy(from)} to ${dmy(to)}` : dmy(from || to));
const SPAN = (from, to) => `CASE WHEN ${to} IS NULL OR ${to} = ${from} THEN ${DAY(from)} ELSE ${DAY(from)} || ' to ' || ${DAY(to)} END`;
const STAFF = "(SELECT e.full_name FROM employee e WHERE e.employee_id = x.employee_id)";
const FILE_REF = "(SELECT d.ref FROM dossier d WHERE d.dossier_id = x.dossier_id)";
const PLATE = "(SELECT v.registration FROM vehicle v WHERE v.vehicle_id = x.vehicle_id)";
const DELETED = (status) => `CASE WHEN x.is_deleted THEN 'DELETED' ELSE ${status} END`;
/** What is only offered, unticked: one query each, [type, sql with $1 = this record's id, why]. */
const offers = (pk, ...queries) => async (c, row) => {
  const out = [];
  for (const [type, sql, why] of queries) {
    const { rows } = await c.query(sql, [row[pk]]);
    for (const r of rows) out.push({ type, id: r.id, ticked: false, why });
  }
  return out;
};

/** The other dates of a record that repeats: left alone, the last of them makes the next one. */
const SERIES = 200;
const repeats = (table, pk, what) => async (c, row) => {
  if (!row.recurrence_series_id) return [];
  const { rows } = await c.query(
    `SELECT ${pk} AS id FROM ${table} WHERE recurrence_series_id = $1 AND ${pk} <> $2 ORDER BY created_at LIMIT ${SERIES}`,
    [row.recurrence_series_id, row[pk]],
  );
  return rows.map((r) => ({ type: table, id: r.id, ticked: true, why: `another date of the same repeating ${what}` }));
};

/**
 * A Library document filed against nothing: no record, no operation file, no
 * client, no supplier, and not a picture or an upload another screen owns.
 * everyday-rules.js then checks that nothing uses it.
 */
const UNFILED = `x.entity_ref IS NULL AND x.dossier_id IS NULL AND x.client_id IS NULL AND x.supplier_id IS NULL
  AND x.public_media_scope IS NULL AND COALESCE(x.doc_type, '') <> ALL (ARRAY[${OTHER_TYPES.map((t) => `'${t}'`).join(", ")}])`;

const EVERYDAY = {
  extra_charge_simulation: paper({
    table: "extra_charge_simulation", pk: "extra_charge_simulation_id", label: "Extra Charge Simulation",
    named: `concat_ws(', ', x.shipping_line, ${FILE_REF}, ${DAY("x.created_at")})`,
    describe: (r) => ({ number: r.of || join(", ", r.shipping_line, dmy(r.created_at)), status: null, amount: r.total_amount }),
    find: {
      from: `extra_charge_simulation x LEFT JOIN dossier d ON d.dossier_id = x.dossier_id LEFT JOIN client_master cm ON cm.client_id = d.client_id LEFT JOIN app_user u ON u.user_id = x.created_by`,
      words: ["x.shipping_line", "x.containers", "d.ref", "d.title", "cm.legal_name", "cm.name", "u.full_name"],
      more: `x.total_amount AS amount, x.currency, d.ref AS file_ref, COALESCE(${CLIENT}, u.full_name) AS party`,
    },
  }),

  meeting: paper({
    table: "meeting", pk: "meeting_id", label: "Meeting",
    describe: (r) => ({ number: r.subject, status: null }),
    find: {
      from: "meeting x LEFT JOIN client_master cm ON cm.client_id = x.client_id LEFT JOIN lead l ON l.lead_id = x.lead_id LEFT JOIN app_user u ON u.user_id = x.organiser_id",
      number: "x.subject",
      words: ["x.subject", "x.location", "cm.legal_name", "cm.name", "l.company_name", "u.full_name"],
      more: `${DAY("x.scheduled_at")} AS title, COALESCE(${CLIENT}, l.company_name, u.full_name) AS party`,
    },
  }),

  // A personal task is its owner's alone: it is called by whose it is, never by what it says.
  task: paper({
    table: "task", pk: "task_id", label: "Task",
    named: "CASE WHEN x.is_personal THEN 'Personal, ' || (SELECT u.full_name FROM app_user u WHERE u.user_id = x.created_by) ELSE x.title END",
    describe: (r) => ({ number: r.of || (r.is_personal ? "Personal" : r.title), status: r.is_deleted ? "DELETED" : r.status }),
    find: {
      from: "task x LEFT JOIN app_user a ON a.user_id = x.assigned_to LEFT JOIN app_user u ON u.user_id = x.created_by LEFT JOIN dossier d ON d.dossier_id = x.dossier_id",
      words: ["CASE WHEN NOT x.is_personal THEN x.title END", "a.full_name", "u.full_name", "d.ref"],
      more: `${DAY("x.due_at")} AS title, ${DELETED("x.status")} AS status, COALESCE(a.full_name, u.full_name) AS party, d.ref AS file_ref`,
    },
    related: repeats("task", "task_id", "task"),
  }),

  calendar_event: paper({
    table: "calendar_event", pk: "calendar_event_id", label: "Calendar Event",
    describe: (r) => ({ number: r.title, status: r.is_deleted ? "DELETED" : null }),
    find: {
      from: "calendar_event x LEFT JOIN app_user u ON u.user_id = x.created_by",
      number: "x.title",
      words: ["x.title", "x.location", "u.full_name"],
      more: `${DAY("x.start_at")} AS title, ${DELETED("NULL")} AS status, u.full_name AS party, ${KIND("x.event_type")} AS kind`,
    },
    related: async (c, row) => [
      ...(await offers("calendar_event_id",
        ["meeting", "SELECT meeting_id AS id FROM meeting WHERE calendar_event_id = $1", "the meeting it was made for"],
        ["training", "SELECT training_id AS id FROM training WHERE calendar_event_id = $1", "the training it was made for"])(c, row)),
      ...(await repeats("calendar_event", "calendar_event_id", "event")(c, row)),
    ],
  }),

  vacancy: paper({
    table: "vacancy", pk: "vacancy_id", label: "Vacancy",
    describe: (r) => ({ number: r.title }),
    find: {
      from: "vacancy x LEFT JOIN corporate_entity ce ON ce.entity_id = x.entity_id",
      number: "x.title",
      words: ["x.title", "x.department", "x.location", "ce.legal_name"],
      more: "x.department AS title, x.status, ce.legal_name AS party",
    },
    children: kids("vacancy_id", ["job_applicant", "SELECT applicant_id AS id FROM job_applicant WHERE vacancy_id = $1 ORDER BY created_at"]),
    related: offers("vacancy_id", ["hr_contract", "SELECT hr_contract_id AS id FROM hr_contract WHERE vacancy_id = $1 ORDER BY created_at", "a contract written for this job"]),
  }),

  job_applicant: paper({
    table: "job_applicant", pk: "applicant_id", label: "Applicant",
    describe: (r) => ({ number: r.full_name }),
    find: {
      from: "job_applicant x LEFT JOIN vacancy v ON v.vacancy_id = x.vacancy_id",
      number: "x.full_name",
      words: ["x.full_name", "x.email", "x.phone", "v.title"],
      more: "COALESCE(v.title, 'Open application') AS title, x.status, x.email::text AS party",
    },
    children: kids("applicant_id", ["talent_pool", "SELECT talent_pool_id AS id FROM talent_pool WHERE applicant_id = $1 ORDER BY created_at"]),
    related: offers("applicant_id",
      ["job_applicant", "SELECT applicant_id AS id FROM job_applicant WHERE sourced_from_applicant_id = $1 ORDER BY created_at", "the same person, put forward for another job"],
      ["talent_pool", "SELECT sourced_from_talent_pool_id AS id FROM job_applicant WHERE applicant_id = $1 AND sourced_from_talent_pool_id IS NOT NULL", "the talent pool entry they came from"]),
  }),

  talent_pool: paper({
    table: "talent_pool", pk: "talent_pool_id", label: "Talent Pool Entry",
    describe: (r) => ({ number: r.full_name, status: r.is_active === false ? "ARCHIVED" : null }),
    find: {
      from: "talent_pool x",
      number: "x.full_name",
      words: ["x.full_name", "x.email", "x.phone", "x.job_title"],
      more: "x.job_title AS title, CASE WHEN NOT x.is_active THEN 'ARCHIVED' END AS status, x.email::text AS party",
    },
    related: offers("talent_pool_id",
      ["job_applicant", "SELECT applicant_id AS id FROM job_applicant WHERE sourced_from_talent_pool_id = $1 ORDER BY created_at", "the same person, put forward for a job"]),
  }),

  leave_request: paper({
    table: "leave_request", pk: "leave_request_id", label: "Leave Request",
    named: `concat_ws(', ', ${STAFF}, ${SPAN("x.starts_on", "x.ends_on")})`,
    describe: (r) => ({ number: r.of || span(r.starts_on, r.ends_on), amount: r.amount }),
    find: {
      from: "leave_request x LEFT JOIN employee e ON e.employee_id = x.employee_id LEFT JOIN leave_type t ON t.leave_type_id = x.leave_type_id",
      words: ["e.full_name", "e.staff_no", "t.name", "x.reason"],
      more: `COALESCE(t.name, ${KIND("x.kind")}) AS title, x.status, e.staff_no AS party`,
    },
  }),

  // Found by the day it is about: the app writes it the night after.
  attendance_day: paper({
    table: "attendance_day", pk: "attendance_day_id", label: "Attendance Day",
    named: `concat_ws(', ', ${STAFF}, ${DAY("x.work_date")})`,
    describe: (r) => ({ number: r.of || dmy(r.work_date), status: r.corrected_status || r.status }),
    find: {
      from: "attendance_day x LEFT JOIN employee e ON e.employee_id = x.employee_id",
      words: ["e.full_name", "e.staff_no"],
      more: "e.staff_no AS title, COALESCE(x.corrected_status, x.status) AS status",
      on: "x.work_date",
    },
  }),

  appraisal_cycle: paper({
    table: "appraisal_cycle", pk: "appraisal_cycle_id", label: "Appraisal Cycle",
    describe: (r) => ({ number: r.name }),
    find: {
      from: "appraisal_cycle x",
      number: "x.name",
      words: ["x.name", "x.code"],
      more: `${SPAN("x.starts_on", "x.ends_on")} AS title, x.status`,
    },
  }),

  training: paper({
    table: "training", pk: "training_id", label: "Training",
    describe: (r) => ({ number: r.title }),
    find: {
      from: "training x LEFT JOIN employee e ON e.employee_id = x.facilitator_employee_id",
      number: "x.title",
      words: ["x.title", "x.facilitator", "x.location", "e.full_name"],
      more: `${DAY("COALESCE(x.scheduled_on, x.starts_at::date)")} AS title, x.status, COALESCE(e.full_name, x.facilitator) AS party`,
    },
  }),

  onboarding_checklist: paper({
    table: "onboarding_checklist", pk: "onboarding_checklist_id", label: "Onboarding Checklist",
    named: `COALESCE(${STAFF}, (SELECT a.full_name FROM job_applicant a WHERE a.applicant_id = x.applicant_id))`,
    describe: (r) => ({ number: r.of || dmy(r.starts_on || r.created_at) }),
    find: {
      from: "onboarding_checklist x LEFT JOIN employee e ON e.employee_id = x.employee_id LEFT JOIN job_applicant a ON a.applicant_id = x.applicant_id LEFT JOIN onboarding_template t ON t.onboarding_template_id = x.onboarding_template_id",
      words: ["e.full_name", "e.staff_no", "a.full_name", "t.name"],
      more: "t.name AS title, x.status, e.staff_no AS party",
    },
  }),

  // Everything recorded about a vehicle goes with it (links.js, OWNED); its
  // line in the asset register is the accounts', so it is only offered.
  vehicle: paper({
    table: "vehicle", pk: "vehicle_id", label: "Vehicle",
    describe: (r) => ({ number: r.registration }),
    find: {
      from: "vehicle x LEFT JOIN corporate_entity ce ON ce.entity_id = x.entity_id",
      number: "x.registration",
      words: ["x.registration", "x.category"],
      more: "x.category AS title, x.status, ce.legal_name AS party",
    },
    children: kids("vehicle_id",
      ["fleet_dispatch", "SELECT fleet_dispatch_id AS id FROM fleet_dispatch WHERE vehicle_id = $1 ORDER BY created_at"],
      ["work_order", "SELECT work_order_id AS id FROM work_order WHERE vehicle_id = $1 ORDER BY created_at"]),
    related: async (c, row) => (row.asset_id ? [{ type: "asset", id: row.asset_id, ticked: false, why: "its line in the asset register" }] : []),
  }),

  driver_license: paper({
    table: "driver_license", pk: "driver_license_id", label: "Driving Licence",
    named: `concat_ws(', ', ${STAFF}, COALESCE(x.license_number, 'Class ' || x.license_class))`,
    describe: (r) => ({ number: r.of || r.license_number || `Class ${r.license_class}` }),
    find: {
      from: "driver_license x LEFT JOIN employee e ON e.employee_id = x.employee_id",
      words: ["x.license_number", "x.license_class", "e.full_name", "e.staff_no"],
      more: "'Class ' || x.license_class AS title, e.staff_no AS party",
    },
  }),

  fleet_dispatch: paper({
    table: "fleet_dispatch", pk: "fleet_dispatch_id", label: "Dispatch",
    named: `concat_ws(', ', ${PLATE}, ${DAY("COALESCE(x.check_out_at, x.created_at)")})`,
    describe: (r) => ({ number: r.of || dmy(r.check_out_at || r.created_at) }),
    find: {
      from: "fleet_dispatch x LEFT JOIN vehicle v ON v.vehicle_id = x.vehicle_id LEFT JOIN employee e ON e.employee_id = x.driver_employee_id LEFT JOIN dossier d ON d.dossier_id = x.dossier_id",
      words: ["v.registration", "e.full_name", "d.ref"],
      more: "x.status, e.full_name AS party, d.ref AS file_ref",
    },
  }),

  work_order: paper({
    table: "work_order", pk: "work_order_id", label: "Work Order",
    named: `concat_ws(', ', COALESCE(${PLATE}, (SELECT q.label FROM wms_equipment q WHERE q.wms_equipment_id = x.wms_equipment_id)), ${DAY("x.opened_on")})`,
    describe: (r) => ({ number: r.of || dmy(r.opened_on), amount: r.cost }),
    find: {
      from: "work_order x LEFT JOIN vehicle v ON v.vehicle_id = x.vehicle_id LEFT JOIN wms_equipment q ON q.wms_equipment_id = x.wms_equipment_id LEFT JOIN dossier d ON d.dossier_id = x.dossier_id",
      words: ["v.registration", "q.label", "x.description", "d.ref"],
      more: `${KIND("x.kind")} AS title, x.status, x.cost AS amount, d.ref AS file_ref`,
    },
  }),

  // Since 15540 an office expense is a payment request; the old row only remembers it.
  office_expense: paper({
    table: "office_expense", pk: "office_expense_id", label: "Office Expense",
    describe: (r) => ({ number: r.label, amount: r.amount }),
    find: {
      from: "office_expense x LEFT JOIN supplier_master sm ON sm.supplier_id = x.supplier_id",
      number: "x.label",
      words: ["x.label", "x.category", "x.notes", "sm.legal_name", "sm.name"],
      more: `${DAY("x.expense_date")} AS title, x.status, x.amount, x.currency, COALESCE(NULLIF(sm.legal_name, ''), sm.name) AS party, ${KIND("x.category")} AS kind`,
    },
    children: kids("office_expense_id",
      ["cash_request", "SELECT cash_request_id AS id FROM office_expense WHERE office_expense_id = $1 AND cash_request_id IS NOT NULL"]),
  }),

  asset: paper({
    table: "asset", pk: "asset_id", label: "Asset",
    describe: (r) => ({ number: join(" ", r.tag, r.label), amount: r.acquisition_cost }),
    find: {
      from: "asset x LEFT JOIN corporate_entity ce ON ce.entity_id = x.entity_id",
      number: "concat_ws(' ', NULLIF(x.tag, ''), x.label)",
      words: ["x.tag", "x.label"],
      more: `${DAY("x.acquired_on")} AS title, x.status, x.acquisition_cost AS amount, ce.legal_name AS party`,
    },
    children: kids("asset_id",
      ["cash_request", "SELECT cash_request_id AS id FROM cash_request WHERE source_kind = 'ASSET_PURCHASE' AND source_id = $1 ORDER BY created_at"]),
    related: offers("asset_id", ["vehicle", "SELECT vehicle_id AS id FROM vehicle WHERE asset_id = $1 ORDER BY created_at", "the vehicle it stands for"]),
  }),

  library_document: paper({
    table: "document_vault", pk: "doc_id", label: "Library Document",
    describe: (r) => ({ number: r.original_name || r.title || r.doc_type }),
    find: {
      from: "document_vault x LEFT JOIN app_user u ON u.user_id = x.uploaded_by",
      number: "COALESCE(x.title, x.original_name, x.doc_type)",
      words: ["x.title", "x.original_name", "x.doc_type", "u.full_name"],
      more: "x.original_name AS title, CASE WHEN x.trashed_at IS NOT NULL THEN 'IN_TRASH' ELSE x.status END AS status, u.full_name AS party",
      where: UNFILED,
    },
  }),

  // Groups only: a conversation between two people is theirs (everyday-rules.js).
  comms_group: paper({
    table: "comms_group", pk: "group_id", label: "Chat Group",
    describe: (r) => ({ number: r.name }),
    find: {
      from: `comms_group x LEFT JOIN dossier d ON d.dossier_id = x.dossier_id LEFT JOIN client_master cm ON cm.client_id = x.client_id`,
      number: "x.name",
      words: ["x.name", "x.topic", "d.ref", "cm.legal_name", "cm.name"],
      more: `(SELECT count(*) FROM comms_message m WHERE m.group_id = x.group_id) || ' messages' AS title, x.status, ${CLIENT} AS party, d.ref AS file_ref, ${KIND("x.kind")} AS kind`,
      where: "COALESCE(x.kind, '') NOT IN ('DIRECT', 'AUDITOR')",
    },
  }),
};

module.exports = { EVERYDAY };
