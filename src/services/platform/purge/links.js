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
];

/** A row that has another of its own, held only by an id: that one goes too. */
const BRINGS = {
  transit_order: [["signature_request_id", "signature_request", "request_id"]],
  meeting: [["calendar_event_id", "calendar_event", "calendar_event_id"]],
  // What its approval opened (money.js refuses it once paid or on a payslip).
  salary_advance_request: [["salary_advance_id", "salary_advance", "salary_advance_id"]],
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
