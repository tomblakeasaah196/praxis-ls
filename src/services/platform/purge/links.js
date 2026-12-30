/**
 * What a purge does with a link the schema does not declare (the purge brief of
 * 26/12/2026, part A).
 *
 * Many rows point at a record only by a text such as "transit_order:<id>", or
 * by a uuid column nobody made a foreign key: signatures, approvals, bell
 * alerts, reminders, tasks, unsent emails, secure links. The walk in plan.js
 * follows foreign keys, so it never sees them, and until this file existed only
 * a client, a supplier or a lead had a few of them collected by name.
 *
 * They are found from the schema now (catalogue.js, `undeclared`), like the
 * foreign keys are, so a table added next year is covered without anyone
 * remembering this file. An id is unique across the whole database, so a column
 * holding the id of a purged row is about that row, whatever the word in front
 * of it: "invoice:", "final_invoice:" and "approval:" all name the same paper.
 *
 * WHAT HAPPENS TO THE ROW follows the walk's own rule:
 *
 *   NOT NULL   it cannot exist without its record: it goes
 *   nullable   it stays, and the link is cleared
 *   a list     it stays, and the id is taken out of the list
 *
 * and GOES below names the nullable ones that are nevertheless about the record
 * and nothing else.
 */
"use strict";

/** Nullable, and still worth nothing without the record: these rows go. */
const GOES = new Set([
  "notification.entity_ref",
  "reminder.entity_ref",
  "task.entity_id",
  "task.dossier_id",
  "calendar_event.entity_id",
  "email_draft.entity_ref",
  "secure_link.entity_ref",
  "email_attachment_classification.suggested_entity_ref",
  // The cost an automatic recorder wrote for the record. `document_ref`, the
  // paper a person named on a cost of their own, is only cleared.
  "cost_entry.source_ref",
  // A request to pay this very paper. (Unticked, it stays and stops naming it.)
  "cash_request.source_id",
  // What an office expense became (15540): without its request the old row remembers nothing.
  "office_expense.cash_request_id",
  // The reward an appraisal gave, waiting for its payslip (everyday-rules.js refuses one already on it).
  "employee_earning.source_ref",
]);

/**
 * Read by a rule of their own: files (files.js), emails (the request's choice),
 * one-time codes and signing windows (traces.js: another paper's signature may
 * rest on them), and the accounts (plan.js).
 */
const OWN_RULE = new Set([
  "document_vault.entity_ref",
  "document_vault.supplier_id",
  // Its own id, kept by the documents module beside doc_id.
  "document_vault.doc_uuid",
  "email_thread.entity_ref",
  "email_thread.converted_entity_ref",
  "email_send_log.entity_ref",
  "email_inbound_legacy.entity_ref",
  "signature_otp.entity_ref",
  "signing_window.opened_for_entity_ref",
  "signing_window.otp_challenge_id",
  "document_signature.signing_window_id",
  "journal_entry.source_doc_ref",
]);

/**
 * Nullable foreign keys that are PART of the row they point at, for every kind
 * of purge. The scan of a printed page belongs to the print; a one-time link to
 * approve belongs to the approval; what the assistant read about a file belongs
 * to the file.
 */
const OWNED = [
  "document_signature.signature_request_id",
  "approval_token.approval_task_id",
  "signature_ingest.print_job_id",
  "signature_print_job.request_id",
  "signature_print_job.party_id",
  "ai_document.dossier_id",
  // The warehouse entry made from a goods received note.
  "grn_inbound.source_grn_id",
  // The days a leave took and gave back, and the advance asked for as one.
  "leave_ledger.leave_request_id",
  "salary_advance.leave_request_id",
  "kpi_target.appraisal_cycle_id",
  "appraisal.appraisal_cycle_id",
  // The bank letter filed with its account's documents (16115).
  "treasury_account_document.letter_id",
  "fuel_log.vehicle_id",
  "fleet_incident.vehicle_id",
];

/**
 * Rows a purged row has to itself, that no foreign key says are its own: the
 * one whose id it carries (`col`), or those `where` finds, $1 being the purged
 * row's id. `asked` ones go only when that row was asked for itself: an
 * attendance day taken back with its leave leaves the person's clock-ins alone.
 */
const THE_DAY = "employee_id = (SELECT d.employee_id FROM attendance_day d WHERE d.attendance_day_id = $1) AND work_date = (SELECT d.work_date FROM attendance_day d WHERE d.attendance_day_id = $1)";
const BRINGS = {
  transit_order: [{ col: "signature_request_id", table: "signature_request" }],
  meeting: [{ col: "calendar_event_id", table: "calendar_event" }],
  training: [{ col: "calendar_event_id", table: "calendar_event" }],
  candidate_interview: [{ col: "calendar_event_id", table: "calendar_event" }],
  // What its approval opened (money.js refuses it once paid or on a payslip).
  salary_advance_request: [{ col: "salary_advance_id", table: "salary_advance" }],
  // The days it was counted on, but not one somebody corrected by hand.
  leave_request: [{ table: "attendance_day", where: "leave_request_id = $1 AND corrected_status IS NULL" }],
  attendance_day: [
    { col: "attendance_id", table: "attendance_log", asked: true },
    { table: "hr_query", where: `${THE_DAY} AND source IN ('CLOCK_IN', 'RECONCILE')`, asked: true },
    { table: "attendance_reminder", where: THE_DAY, asked: true },
  ],
};

/**
 * Rows the app writes about a record while nobody touches it: a reminder that
 * falls due, a bell, the assistant re-reading a card, a page opened. They are
 * removed, and logged, but they are not what the CEO approved, so one more of
 * them does not send the request back for a new approval (plan.js, hashOf).
 */
const PASSING = new Set([
  "notification", "reminder", "workspace_reminder", "ai_document", "ai_chunk", "ai_action_run",
  "email_binding_suggestion", "email_attachment_classification", "email_send_log", "secure_link_view",
  "signature_scan", "quotation_view", "document_activity", "portal_notify_outbox", "portal_notify_sent", "task_notice",
  "record_change",
]);

/** What a purge does with this undeclared link: 'goes', 'clear', 'remove' (from a list) or null (its own rule). */
function ruleFor(table, link) {
  const name = `${table}.${link.col}`;
  if (OWN_RULE.has(name)) return null;
  if (link.kind === "uuids") return "remove";
  if (!link.nullable || GOES.has(name)) return "goes";
  return "clear";
}

const UUID = /[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/;
/** The same, for SQL: the id inside a reference such as "invoice:<id>". */
const UUID_SQL = "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}";
/** The id a reference names, in lower case as Postgres prints it, or null. */
function idIn(ref) {
  const m = UUID.exec(String(ref || ""));
  return m ? m[0].toLowerCase() : null;
}
const isUuid = (v) => typeof v === "string" && v.length === 36 && UUID.test(v);

module.exports = { GOES, OWN_RULE, OWNED, BRINGS, PASSING, ruleFor, idIn, isUuid, UUID_SQL };
