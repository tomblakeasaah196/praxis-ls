/**
 * What each table is called where a person reads it: the preview's "What
 * Goes" and "Kept, Link Cleared" lines, a refusal, the CEO's approval email and
 * the receipt. One map, [one, many], so "Portal Notify Sent" is never shown to
 * an owner. A table missing here falls back to its name in plain lower case;
 * add it here when one turns up.
 */
"use strict";

const WORDS = {
  // The records a purge is asked for
  client_master: ["client", "clients"],
  supplier_master: ["supplier", "suppliers"],
  lead: ["lead", "leads"],
  dossier: ["operation file", "operation files"],
  costing: ["costing", "costings"],
  quotation: ["quotation", "quotations"],
  invoice: ["invoice or credit note", "invoices and credit notes"],
  journal_entry: ["journal entry", "journal entries"],
  journal_line: ["journal line", "journal lines"],
  document_vault: ["file", "files"],

  // A client's or supplier's own details
  client_address: ["client address", "client addresses"],
  client_bank_account: ["client bank account", "client bank accounts"],
  client_beneficial_owner: ["client owner on file", "client owners on file"],
  client_contact: ["contact", "contacts"],
  client_document: ["client document", "client documents"],
  client_onboarding_step: ["onboarding step", "onboarding steps"],
  client_request: ["client portal request", "client portal requests"],
  client_notify_person: ["person told about their updates", "people told about their updates"],
  supplier_address: ["supplier address", "supplier addresses"],
  supplier_bank_account: ["supplier bank account", "supplier bank accounts"],
  supplier_beneficial_owner: ["supplier owner on file", "supplier owners on file"],
  supplier_contact: ["supplier contact", "supplier contacts"],
  supplier_document: ["supplier document", "supplier documents"],
  party_alias: ["other name they go by", "other names they go by"],
  party_verified_domain: ["email domain on file", "email domains on file"],
  party_change_request: ["requested change to their details", "requested changes to their details"],
  party_registration: ["registration", "registrations"],
  compliance_doc_request: ["compliance document request", "compliance document requests"],
  compliance_doc_received: ["compliance document received", "compliance documents received"],
  compliance_flag: ["compliance flag", "compliance flags"],
  compliance_waiver: ["compliance waiver", "compliance waivers"],
  entity_person: ["organisation chart position", "organisation chart positions"],
  success_story: ["success story", "success stories"],
  success_story_dossier: ["success story file link", "success story file links"],

  // The client portal
  portal_access: ["portal access", "portal accesses"],
  portal_user: ["portal sign-in", "portal sign-ins"],
  portal_invite: ["portal invitation", "portal invitations"],
  portal_login_code: ["portal sign-in code", "portal sign-in codes"],
  portal_passkey: ["portal passkey", "portal passkeys"],
  portal_push_subscription: ["portal phone notification", "portal phone notifications"],
  portal_session: ["portal session", "portal sessions"],
  portal_notify_outbox: ["portal update waiting to be sent", "portal updates waiting to be sent"],
  portal_notify_sent: ["portal update sent", "portal updates sent"],
  portal_notify_setting: ["portal update setting", "portal update settings"],
  client_message: ["portal chat message", "portal chat messages"],
  client_message_attachment: ["portal chat attachment", "portal chat attachments"],
  client_message_cursor: ["portal chat read marker", "portal chat read markers"],

  // Sales
  lead_activity: ["lead activity", "lead activities"],
  quote_request: ["quote request", "quote requests"],
  quote_request_attachment: ["quote request attachment", "quote request attachments"],
  contact_enquiry: ["website enquiry", "website enquiries"],
  contact_enquiry_attachment: ["website enquiry attachment", "website enquiry attachments"],
  contact_enquiry_response: ["website enquiry reply", "website enquiry replies"],
  meeting: ["meeting", "meetings"],
  meeting_note: ["meeting note", "meeting notes"],
  meeting_discovery_section: ["meeting discovery section", "meeting discovery sections"],
  quotation_line: ["quotation line", "quotation lines"],
  quotation_section: ["quotation section", "quotation sections"],
  quotation_view: ["quotation opening", "quotation openings"],
  costing_line: ["costing line", "costing lines"],
  costing_approval_snapshot: ["costing approval record", "costing approval records"],
  costing_nudge: ["costing reminder", "costing reminders"],
  margin_simulation: ["margin simulation", "margin simulations"],
  margin_simulation_line: ["margin simulation line", "margin simulation lines"],
  extra_charge_simulation: ["extra charge simulation", "extra charge simulations"],
  invoice_line: ["invoice line", "invoice lines"],
  invoice_client_bundle: ["invoice bundle", "invoice bundles"],
  invoice_client_bundle_item: ["invoice bundle item", "invoice bundle items"],

  // Operations and purchasing
  dossier_container_line: ["container line", "container lines"],
  dossier_extra_charge: ["file's extra charge settings", "files' extra charge settings"],
  dossier_container_unit: ["container", "containers"],
  dossier_itinerary_leg: ["itinerary leg", "itinerary legs"],
  milestone_instance: ["milestone", "milestones"],
  milestone_commitment_change: ["milestone date change", "milestone date changes"],
  milestone_taken_off: ["milestone taken off a file", "milestones taken off files"],
  milestone_rebaseline_log: ["milestone replanning", "milestone replannings"],
  delivery_note: ["delivery note", "delivery notes"],
  delivery_note_line: ["delivery note line", "delivery note lines"],
  delivery_note_container: ["delivery note container", "delivery note containers"],
  purchase_order: ["purchase order", "purchase orders"],
  purchase_order_item: ["purchase order line", "purchase order lines"],
  supplier_invoice: ["supplier invoice", "supplier invoices"],
  supplier_invoice_line: ["supplier invoice line", "supplier invoice lines"],
  office_expense: ["office expense", "office expenses"],
  cost_entry: ["cost entry", "cost entries"],

  // Mail
  email_thread: ["email conversation", "email conversations"],
  email_message: ["email", "emails"],
  email_attachment: ["email attachment", "email attachments"],
  email_attachment_classification: ["email attachment filing suggestion", "email attachment filing suggestions"],
  email_binding_suggestion: ["suggested email link", "suggested email links"],
  email_message_state: ["read or starred mark on an email", "read or starred marks on emails"],
  email_thread_label: ["email label", "email labels"],
  email_thread_share: ["shared email conversation", "shared email conversations"],
  email_followup: ["email follow-up", "email follow-ups"],
  email_thread_note: ["note on an email conversation", "notes on email conversations"],
  email_thread_summary: ["email conversation summary", "email conversation summaries"],
  email_thread_lock: ["email conversation lock", "email conversation locks"],
  email_send_log: ["record of an email Praxis sent", "records of emails Praxis sent"],
  email_archive: ["sealed email record", "sealed email records"],
  email_certified_copy: ["certified copy of emails", "certified copies of emails"],

  // Internal chat
  comms_group: ["chat group", "chat groups"],
  comms_member: ["chat group member", "chat group members"],
  comms_message: ["chat message", "chat messages"],
  comms_attachment: ["chat attachment", "chat attachments"],
  comms_media: ["chat media item", "chat media items"],
  comms_reaction: ["chat reaction", "chat reactions"],
  comms_star: ["starred chat message", "starred chat messages"],
  comms_draft: ["unsent chat draft", "unsent chat drafts"],
  comms_receipt_mark: ["chat read receipt", "chat read receipts"],
  comms_scheduled_message: ["scheduled chat message", "scheduled chat messages"],
  comms_call: ["call", "calls"],
  comms_call_recording: ["call recording", "call recordings"],
  comms_call_summary: ["call summary", "call summaries"],
  comms_call_transcript: ["call transcript", "call transcripts"],
  comms_call_live_log: ["call log entry", "call log entries"],

  // Everyday work
  task: ["task", "tasks"],
  task_watcher: ["person following a task", "people following tasks"],
  task_milestone: ["task milestone link", "task milestone links"],
  calendar_event: ["calendar event", "calendar events"],
  notification: ["notification", "notifications"],
  reminder: ["reminder", "reminders"],
  approval_task: ["approval", "approvals"],
  document_signature: ["signature", "signatures"],
  signature_request: ["signature request", "signature requests"],
  attachment_extraction: ["text read from a file", "texts read from files"],
  media_attachment: ["attached picture", "attached pictures"],
  ai_document: ["document read by Praxis AI", "documents read by Praxis AI"],
  ai_chunk: ["Praxis AI search entry", "Praxis AI search entries"],
};

/** "1 portal chat read marker", "3 portal chat read markers". */
function words(table, n = 2) {
  const w = WORDS[table];
  if (w) return w[n === 1 ? 0 : 1];
  return String(table).replace(/_/g, " ");
}

/** The singular, capitalised, for a single record's line: "Portal chat read marker". */
function what(table) {
  const s = words(table, 1);
  return s.charAt(0).toUpperCase() + s.slice(1);
}

module.exports = { WORDS, words, what };
