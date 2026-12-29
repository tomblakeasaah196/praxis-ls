/**
 * The few values the filler cannot work out from the shape of a table.
 * Everything else is read from the database (fill.js). Keep this short: a line
 * here is a table somebody has to remember.
 */
"use strict";

const { PEOPLE } = require("./people");

/** `table.column`: a value, or a function of the row being written. */
const VALUES = {
  "comms_group.kind": "DM",
  "comms_message.body": ({ filler, side, writer }) => `${filler.text(side, "comms_message", "body")} from ${writer.full_name}`,
  "event_log.event_type_key": "EMPLOYEE_UPDATED",
  "event_log.payload": ({ subject, writer }) => JSON.stringify({ full_name: subject.full_name, email: subject.email, by: writer.full_name }),
  "event_log.entity_ref": ({ subject }) => `employee:${subject.employee_id}`,
  "immutable_ledger.after_json": ({ subject }) => JSON.stringify({ full_name: subject.full_name, base_salary: subject.base_salary }),
  "notification.event_type_key": "EMPLOYEE_UPDATED",
  // Enough budget, or Praxis AI answers nobody.
  "ai_budget_period.soft_cap_xaf": 900000000000, "ai_budget_period.hard_cap_xaf": 900000000001,
  // Codes and formats a rule of the table insists on.
  "client_application.country_code": "CM",
  "client_message_cursor.thread_key": "general",
  "client_onboarding_template.step_key": ({ side, i }) => `WALL_${side.toUpperCase()}_${i}`,
  "company_letter.kind": "DUNNING_LETTER",
  "company_letter.treasury_account_id": null,
  "document_signature.identity_source": "SESSION",
  "email_image_trust.sender_address": ({ i, side }) => `trusted${side}${i}@files.test`,
  "email_message.direction": "OUT",
  "email_certified_copy.message_ids": async ({ filler, side }) => [await filler.parentOf(side, "email_message", "email_message_id")],
  "email_thread.participants": ({ side }) => PEOPLE.filter((p) => p.user_id && (side === "m" || p.side === side)).map((p) => p.email),
  "email_message.to_address": ({ subject }) => [subject.email],
  "push_subscription.vapid_key_hash": null,
  "leave_ledger.period_year": 2026,
  "salary_advance.first_period_code": "2026-12",
  "salary_advance_request.first_period_code": "2026-12",
  // Payslips in a run that was issued: in an open one nobody may read them, and nothing would be proved.
  "payroll_run_item.payroll_run_id": ({ side, filler }) => (((filler.ledger.sample[side === "b" ? "b" : "a"] || {}).payroll_run || []).find((r) => r.status === "VALIDATED") || {}).payroll_run_id,
  "payroll_run.period_code": ({ i }) => `2026-${String(12 - (i % 12)).padStart(2, "0")}`,
  "recruitment_mail_template.template_key": "APPLICATION_RECEIVED",
  "saved_report.report_key": "receivables_ageing",
  "signature_print_job.print_code": ({ filler }) => { filler.n += 1; return `WA${String(filler.n).padStart(16, "0")}`; },
  "ai_budget_alert.level": ({ i }) => (i % 2 ? 100 : 80),
  "extra_charge_tariff.scope": "LINE",
  "extra_charge_tariff.port_place_id": null,
  "extra_charge_zone.zone_code": ({ side, i }) => `W${side.toUpperCase()}${i}`,
  "milestone_owner.code": ({ side, i }) => `W${side.toUpperCase()}${i}`,
  "paper_language.languages": ["en"],
  "salary_advance_repayment.period_code": "2026-12",
  "working_calendar_day.opens_at": "08:00",
  "working_calendar_day.closes_at": "17:00",
  "task_dependency.depends_on_task_id": async ({ filler, side }) => (filler.ledger.rows[side].task || [])[1],
  "treasury_transfer.target_account_id": async ({ filler, side }) => ((filler.ledger.rows[side] || {}).treasury_account || [])[1],
};

const AFTER = {
  /** One row per company is all these can hold. */
  once: /^(accounting_period|journal|payroll_config|working_calendar|entity_letterhead$|statement_profile)/,
  /** Tables whose name columns are staff names though no column holds a staff id. */
  staffNames: /^(purge_log|immutable_ledger|hr_contract)/,
};

/** Text columns that hold the name or the address of one of our own people, as `table.column`. */
const STAFF_WORDS = /\.(.*_by_(name|email)|(actor|author|user|employee|byline|from|signatory|signer|staff|manager|driver|officer|facilitator|full)_name(_snapshot)?|full_name|author_label|actor_email(_snapshot)?|(from|sender)_address|signer_email|author_email|subject_email|email_address|display_name|work_email_kept|email)$/;
/** Same words, but the person is a client, a supplier, a candidate or a stranger. */
const OUTSIDERS = /^(ai_|client_(?!message)|supplier_|job_applicant|talent_pool|careers_alert|contact_enquiry\.|lead\.|quote_request\.|portal_(user|notify)|portal_access\.subject|payment_proof|q_ticket|debt_party|corporate_entity|entity_contact|entity_person|email_folder|email_image_trust|comms_link_preview|site_leader|delivery_note\.received|transit_order\.signed|quotation\.|signature_party|purchase_order)/;
/** Kept copies of a record or a conversation, where a name travels inside. */
const JSON_WITH_PEOPLE = /^(immutable_ledger|event_log|ai_action_run|ai_message|appraisal|comms_|hr_|task|document_vault\.trash|signature_request|vacancy|email_thread_note|email_draft|user_note)/;

/** Never filled: the wall's own switch, catalogues and settings the app is configured by. */
const NEVER = /^(feature_state|setting|permission|role|role_.*|user_role|capability|field_visibility|event_type|ai_action_catalogue|ai_feature_flag|ai_vendor_credential|chart_of_accounts|posting_rule|geo_place|schema_migration|currency|country_profile|workflow|workflow_step|workflow_version|service_type.*|milestone_template.*|dictionary_item|dictionary_ref|site_.*|integration_secret|user_mfa_recovery_code|user_quick_pin|idempotency_key|password_reset|signature_otp|approval_step_skip)$/;

module.exports = { VALUES, AFTER, NEVER, STAFF_WORDS, OUTSIDERS, JSON_WITH_PEOPLE };
