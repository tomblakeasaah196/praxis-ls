/**
 * Turn a raw ledger row into a sentence a person would recognise.
 *
 * ─────────────────────────────────────────────────────────────────────────
 * WHY THIS EXISTS. Before this, `humanizeEvent(action) + " · " +
 * humanizeRef(entity_ref)` produced strings like
 * "Auth token refreshed · App user c2d39ee8", and every recent-activity
 * surface — Workspace, Governance, notifications — rendered the same
 * mechanical shape. It reads like a debug log, not human activity. This
 * file's job is to produce the sentence a user would actually write for
 * their own action: "You signed in", "You sent a message in Ops", "You
 * changed a role's permissions".
 * ─────────────────────────────────────────────────────────────────────────
 *
 * Four layers, checked in order:
 *
 *   1. SPECIALS. Hand-written sentences for events where the mechanical
 *      derivation reads badly (login, message posted, God-Mode). Always
 *      preferred when the action key matches — it is one bit of data per
 *      row, so a table lookup is fastest and unambiguous.
 *
 *   2. VERB + NOUN. `<domain>.<object>.<verb>` splits into a verb from
 *      VERBS and a noun from NOUN_ARTICLE (via entity_ref if we have one),
 *      composed as "You <past-tense verb> <a/an object>".
 *
 *   3. "<FIELD>_CHANGED". `<domain>.<field>_changed` (vehicle.status_changed,
 *      entity.structure_changed, …) isn't a verb VERBS can match — the whole
 *      segment is the key, not just "changed" — so it gets its own reading:
 *      "You changed <a/an object>'s <field>".
 *
 *   4. GENERIC FALLBACK. "You did <verb> on <a/an object>", never the raw
 *      key. If nothing matches, the row still reads as English.
 *
 * Every path returns a `kind` in the same closed union, mapped to a Pill
 * `Tone` at the render site (see `kindToTone`), so the icon tint stays
 * consistent across the widget.
 */
import type { Tone } from "@/components/ui/pill";
import type { AuditFeedRow } from "@/features/dashboard/use-my-audit-feed";

export type Kind =
  | "security"
  | "message"
  | "send"
  | "create"
  | "update"
  | "delete"
  | "approve"
  | "reject"
  | "money"
  | "export"
  | "view"
  | "generic";

/**
 * Kind → Pill tone. The tone drives the icon well's tint and, when the
 * detail modal opens, the "Sensitive" pill's colour. Keep this map explicit
 * so the widget can render a legend without divining it from CSS.
 */
// @french:keep the names of colours, never shown
export const kindToTone: Record<Kind, Tone> = {
  security: "blue",
  message: "blue",
  send: "blue",
  create: "ok",
  approve: "ok",
  update: "warn",
  export: "warn",
  delete: "bad",
  reject: "bad",
  // No dedicated 'accent' tone in the Pill union — 'orange' is the accent
  // colour in the design system. Money uses it so a payment/receipt stands
  // apart from a generic update.
  money: "orange",
  view: "mute",
  generic: "mute",
};

// ── Layer 1: specials ────────────────────────────────────────────────────
//
// Sentences written for the surface, keyed on the exact `action` string a
// service emits today. When the key matches, the sentence + kind are used
// verbatim — the verb/noun derivation below is never consulted. This is
// where we make particular events read like sentences a person wrote.
//
// The value is either a string or a function of the row's metadata (so
// `comms.message_posted` can name the channel when the emitter knows one).

type SpecialText =
  | { text: string; kind: Kind; sensitive?: boolean }
  | ((meta: Record<string, unknown> | null) => {
      text: string;
      kind: Kind;
      sensitive?: boolean;
    });

// @french:keep the English half: lib/audit-action.ts says it in French
const SPECIALS: Record<string, SpecialText> = {
  // ── operations (live QA, 08/12/2026) ──────────────────────────────────
  // A single past participle the generic layer cannot place: Today read
  // "You did instantiated on an operations file".
  "milestone.instantiated": { text: "You set up an operations file's milestones", kind: "create" },
  "milestone.stage_inserted": { text: "You added a stage to an operations file", kind: "create" },
  "milestone.stage_edited": { text: "You changed a stage of an operations file", kind: "update" },
  "milestone.document_shown": { text: "You chose whether the client sees a stage's document", kind: "update" },
  "milestone.stage_moved": { text: "You moved a stage of an operations file", kind: "update" },
  "milestone.stage_taken_off": { text: "You took a stage off an operations file", kind: "delete" },
  "milestone.free_days_saved": { text: "You changed the days agreed for an empty container", kind: "update" },
  "milestone.empty_due": { text: "An empty container is due back", kind: "generic" },
  "milestone.service_stages_saved": { text: "You changed the milestones of a service", kind: "update" },
  "milestone.stage_put_back": { text: "You put a stage back on an operations file", kind: "create" },
  // ── auth ──────────────────────────────────────────────────────────────
  // `auth.token_refreshed` is deliberately absent — the emit was removed on
  // the server (see src/modules/security/app_user/app_user.service.js) and
  // any legacy row falls through to the generic derivation.
  "auth.login_succeeded": { text: "You signed in", kind: "security" },
  "auth.login_failed": {
    text: "You had a failed sign-in attempt",
    kind: "security",
  },
  "auth.logged_out": { text: "You signed out", kind: "security" },
  "app_user.logged_out": { text: "You signed out", kind: "security" },
  "auth.password_reset_requested": {
    text: "You requested a password reset",
    kind: "security",
  },
  "app_user.password_reset_requested": {
    text: "You requested a password reset",
    kind: "security",
  },
  "auth.password_reset_completed": {
    text: "You reset your password",
    kind: "security",
  },
  "app_user.password_reset_completed": {
    text: "You reset your password",
    kind: "security",
  },
  "app_user.password_set": {
    text: "You changed your password",
    kind: "security",
  },
  "auth.2fa_enabled": { text: "You enabled two-factor auth", kind: "security" },
  "app_user.2fa_enabled": {
    text: "You enabled two-factor auth",
    kind: "security",
  },
  "auth.2fa_disabled": {
    text: "You disabled two-factor auth",
    kind: "security",
  },
  "app_user.2fa_disabled": {
    text: "You disabled two-factor auth",
    kind: "security",
  },
  // The ways in. Their last segment ("registered", "set") is not a verb VERBS knows, so each
  // fell to the generic layer and read "You did registered on a passkey".
  "app_user.passkey.registered": {
    text: "You added a passkey",
    kind: "security",
    sensitive: true,
  },
  "app_user.passkey.removed": {
    text: "You removed a passkey",
    kind: "security",
    sensitive: true,
  },
  "app_user.quick_pin.set": {
    text: "You set up your Quick PIN",
    kind: "security",
    sensitive: true,
  },
  "app_user.quick_pin.changed": {
    text: "You changed your Quick PIN",
    kind: "security",
    sensitive: true,
  },
  "app_user.quick_pin.removed": {
    text: "You turned off your Quick PIN",
    kind: "security",
    sensitive: true,
  },
  "app_user.quick_pin.locked_out": {
    text: "Your Quick PIN was switched off after too many wrong tries",
    kind: "security",
    sensitive: true,
  },

  // ── attendance ────────────────────────────────────────────────────────
  "attendance.clocked_in": { text: "You clocked in", kind: "create" },
  "attendance.clocked_out": { text: "You clocked out", kind: "update" },
  "attendance.offsite_clock_in": {
    text: "You clocked in off-site",
    kind: "create",
  },

  // ── comms (messaging) ─────────────────────────────────────────────────
  "comms.message_posted": (meta) => {
    const channel =
      meta && typeof meta.channel_name === "string" ? meta.channel_name : null;
    return {
      text: channel ? `You sent a message in ${channel}` : "You sent a message",
      kind: "send",
    };
  },
  "comms.certified_export": {
    text: "You printed and authenticated a conversation",
    kind: "export",
  },
  "comms.message_history_read": {
    text: "You looked up what an edited or deleted message said",
    kind: "view",
    sensitive: true,
  },

  // ── certified copies of emails ────────────────────────────────────────
  "email.copy.issued": { text: "You issued a certified copy of emails", kind: "export" },
  "email.copy.downloaded": { text: "You downloaded a certified copy of emails", kind: "export" },
  "email.copy.withdrawn": { text: "You withdrew a certified copy of emails", kind: "delete" },
  // Nobody is signed in on the public page, so these two have no "you".
  "email.copy.opened": { text: "A certified copy of emails was looked up by its code", kind: "view" },
  "email.copy.checked": { text: "A file was checked against a certified copy of emails", kind: "view" },

  // ── RBAC / governance ─────────────────────────────────────────────────
  // permission.changed is emitted through events.UPDATED (see
  // permission.service.js:159); the humaniser matches on the concrete key.
  "permission.changed": {
    text: "You changed a role's permissions",
    kind: "security",
    sensitive: true,
  },
  "permission.updated": {
    text: "You changed a role's permissions",
    kind: "security",
    sensitive: true,
  },
  // iam_role.events.js maps CREATED/UPDATED/ARCHIVED all onto the single
  // security-critical key 'role.changed' (seeded in 9020_seed_rbac_events.sql)
  // — there is no 'role.created' / 'role.updated' / 'role.archived' emitted
  // anywhere in the codebase, so those three keys (the previous shape of this
  // entry) never actually matched and every role change fell through to the
  // generic fallback as "You did changed on a role".
  "role.changed": {
    text: "You changed a role",
    kind: "security",
    sensitive: true,
  },
  // capability.service.js#setForUser deliberately emits 'role.changed' for the
  // Watch-the-Watcher notification but audits under this more specific key —
  // same fix as above, matched on what's actually written.
  "user.capability.changed": {
    text: "You changed a user's capabilities",
    kind: "security",
    sensitive: true,
  },
  "field_visibility.changed": {
    text: "You changed field visibility",
    kind: "security",
    sensitive: true,
  },
  "capability.assigned": {
    text: "You assigned a capability",
    kind: "security",
  },
  "capability.revoked": { text: "You revoked a capability", kind: "security" },

  // ── access reviews ────────────────────────────────────────────────────
  "access_review.created": {
    text: "You started an access review",
    kind: "security",
  },
  "access_review.completed": {
    text: "You completed an access review",
    kind: "security",
  },
  "access_review.entry.decided": {
    text: "You decided an access-review entry",
    kind: "security",
  },

  // ── ledger restore ────────────────────────────────────────────────────
  "audit_ledger.restored": {
    text: "You restored a deleted record",
    kind: "create",
  },
  "soft_delete.restored": {
    text: "You restored a deleted record",
    kind: "create",
  },
  "soft_delete.restore_requested": {
    text: "You requested a restore",
    kind: "update",
  },

  // ── HR recruitment (vacancy.service.js) ─────────────────────────────────
  // Both actions audit under the multi-word key `applicant_added` /
  // `applicant_updated`, which VERBS can't split into a verb — it fell
  // through to the generic layer as "You did applicant updated on a
  // vacancy" (VERBS has no "applicant_updated" entry, and entity_ref is
  // `vacancy:<id>`, not an applicant, so even the noun read wrong).
  "vacancy.applicant_added": {
    text: "You added an applicant to a vacancy",
    kind: "create",
  },
  "vacancy.applicant_updated": {
    text: "You updated an applicant",
    kind: "update",
  },
  // Emitted once, on the HIRED transition, when the applicant's employee
  // record is provisioned (vacancy.service.js:72). No domain prefix at all,
  // so it never had a shot at the verb table.
  employee_provisioned: { text: "You hired an applicant", kind: "create" },

  // Client codes given again in a new shape (numbering_setting.renumber.js).
  // One entry on each client, and one for the act on the numbering scheme.
  "client.renumbered": { text: "You gave a client a new code", kind: "update" },
  "numbering.codes.renumbered": { text: "You renumbered the client codes", kind: "update" },

  // ── client/supplier Smart Copy conversion (party-lifecycle.service.js) ──
  // Action key is `${toKind}.converted_from_${fromKind}` — "converted_from_
  // client" isn't a verb VERBS recognises, so this read as "You did
  // converted from client on a supplier".
  "client.converted_from_supplier": {
    text: "You converted a supplier into a client",
    kind: "create",
  },
  "supplier.converted_from_client": {
    text: "You converted a client into a supplier",
    kind: "create",
  },
  // ── Every remaining action the server writes (lead check, 10/12/2026) ──
  // Each fell to the generic layer ("You did disconnected on a mailbox").
  // audit-action.coverage.test.ts reads every action in src and fails on
  // any that still would. States a system records (a budget reached, a
  // probation ending) are sentences without "You".
  "ai.budget.reached": { text: "The AI budget for the month was reached", kind: "money" },
  "ai.budget.warned": { text: "The AI budget is close to its monthly limit", kind: "money" },
  "ai.usage.recorded": { text: "AI usage was recorded", kind: "generic" },
  "appraisal.reward_withdrawn": { text: "You withdrew an appraisal reward", kind: "update" },
  "appraisal_review.actual_set": { text: "You typed the figure reached in an appraisal review", kind: "update" },
  "appraisal_review.dispute_answered": { text: "You answered a disagreement on an appraisal review", kind: "send" },
  "appraisal_review.removed": { text: "You took someone out of an appraisal round", kind: "delete" },
  "appraisal_review.reopened": { text: "You sent an appraisal review back to draft", kind: "update" },
  "appraisal.reward": { text: "You awarded an appraisal reward", kind: "money" },
  "approval.ceo_override": { text: "You overrode an approval as CEO", kind: "approve", sensitive: true },
  "approval.approved": { text: "You approved a step of an approval chain", kind: "approve" },
  "approval.validated": { text: "You validated a step of an approval chain", kind: "approve" },
  "approval.rejected": { text: "You rejected an approval request", kind: "approve" },
  "approval.skipped": { text: "You skipped a step of an approval chain", kind: "approve" },
  "attendance.clock_out_undone": { text: "You undid a clock-out", kind: "update" },
  "attendance.clock_out_corrected": { text: "You corrected a clock-out", kind: "update" },
  "hr_discipline.lateness_exempted": { text: "You stopped lateness queries for an employee", kind: "update" },
  "hr_discipline.lateness_included": { text: "You resumed lateness queries for an employee", kind: "update" },
  "hr_query.answer_recorded": { text: "You wrote down an employee's answer", kind: "update" },
  "leave_allowance.ended_early": { text: "You ended a leave early", kind: "update" },
  "hr_sanction.proposed": { text: "A warning was prepared automatically", kind: "create" },
  "hr_sanction.dropped": { text: "You dropped a prepared warning", kind: "update" },
  "hr_sanction.ended": { text: "A suspension ended", kind: "update" },
  "attendance.held_for_review": { text: "An attendance record was held for review", kind: "update" },
  "attendance.untrusted_device": { text: "You clocked in from an untrusted device", kind: "security", sensitive: true },
  "notification.device_lapsed": { text: "Your last device stopped getting notifications", kind: "update" },
  "audit_room.answered": { text: "You answered an auditor's request", kind: "send" },
  "audit_room.requested": { text: "An auditor requested a document", kind: "create" },
  "auth.2fa_recovery_code_used": { text: "You used a two-factor recovery code", kind: "security", sensitive: true },
  "auth.2fa_reset": { text: "You reset two-factor authentication", kind: "security", sensitive: true },
  "cash_request.closed_short": { text: "You closed a payment request for less than requested", kind: "update" },
  "client.also_notify_set": { text: "You set who else hears about a client", kind: "update" },
  "supplier.also_notify_set": { text: "You set who else hears about a supplier", kind: "update" },
  "client.cloned_from_origin": { text: "You copied a client's details from the record it came from", kind: "create" },
  "supplier.cloned_from_origin": { text: "You copied a supplier's details from the record it came from", kind: "create" },
  "client.compliance_override": { text: "You overrode a client's compliance check", kind: "security", sensitive: true },
  "supplier.compliance_override": { text: "You overrode a supplier's compliance check", kind: "security", sensitive: true },
  "comms.call_part_rerun": { text: "You ran part of a call summary again", kind: "update" },
  "comms.call_summary_sent": { text: "You sent a call summary", kind: "send" },
  "comms.member_left": { text: "You left a channel", kind: "update" },
  "company_seal.holders": { text: "You changed who holds the company seal", kind: "security", sensitive: true },
  "compliance.document_sent_back": { text: "You sent a document back for correction", kind: "reject" },
  "client.email_paper_matched": { text: "You matched a file received by email to a client's document", kind: "update" },
  "client.email_paper_dismissed": { text: "You said a file received by email is not a client's document", kind: "update" },
  "contact_enquiry.routed_to_lead": { text: "You turned an enquiry into a lead", kind: "create" },
  "currency.base_set": { text: "You set the base currency", kind: "update" },
  "cycle_count.discrepancy_found": { text: "A stock count found a discrepancy", kind: "update" },
  "debt.engaged": { text: "You sent a loan for approval", kind: "send" },
  "debt.drawdown": { text: "You recorded the money of a loan", kind: "money" },
  "debt.drawdown_undone": { text: "You took back the money recorded on a loan", kind: "money" },
  "debt.interest_charged": { text: "The interest of a loan was recorded", kind: "money" },
  "debt.rate_changed": { text: "You changed the rate of a loan", kind: "update" },
  "debt.payment_asked": { text: "You asked for a loan payment", kind: "send" },
  "debt.repaid": { text: "You recorded a loan repayment", kind: "money" },
  "debt.repayment_recorded": { text: "You recorded a loan repayment for approval", kind: "money" },
  "debt.repayment_refused": { text: "You refused a loan repayment", kind: "reject" },
  "debt.change_recorded": { text: "You recorded a penalty or a new rate on a loan for approval", kind: "send" },
  "debt.change_refused": { text: "You refused a penalty or a new rate on a loan", kind: "reject" },
  "debt.penalty_charged": { text: "You added a penalty to a loan", kind: "money" },
  "debt.settled": { text: "A loan was closed", kind: "update" },
  "debt.table_changed": { text: "You entered the bank's repayment table on a loan", kind: "update" },
  "debt.files_changed": { text: "You changed the files that share a loan", kind: "update" },
  "debt.reminders_changed": { text: "You changed the reminders of a loan", kind: "update" },
  "debt.reminder": { text: "A reminder of a loan payment was sent", kind: "send" },
  "debt.interest_not_booked": { text: "The interest of a loan could not be recorded", kind: "update" },
  "debt.party_updated": { text: "You changed a lender or borrower", kind: "update" },
  "document_signature.disowned.lockout": { text: "Signing was locked after a signature was disowned", kind: "security", sensitive: true },
  "document_signature.next_link": { text: "The next signing link was ready to send", kind: "update" },
  "document_signature.your_turn": { text: "A colleague was told it is their turn to sign", kind: "send" },
  "document_signature.otp_sent": { text: "A signing code was sent", kind: "send" },
  "document_signature.reconcile_review": { text: "A paper signature was sent for review", kind: "update" },
  "document_signature.copy_refused": { text: "A signed copy sent back by its signer was refused", kind: "update" },
  "document_signature.scan_anomaly": { text: "A signature check found something unusual", kind: "security", sensitive: true },
  "document_signature.scanned": { text: "A signed document's QR code was checked", kind: "view" },
  "document_signature.scanned_new_ip": { text: "A signed document was checked from a new address", kind: "security" },
  "document_signature.signed": { text: "You signed a document", kind: "approve" },
  "document_vault.deleted_for_good": { text: "You deleted a document for good", kind: "delete" },
  "reference.created": { text: "You added a document to Learning", kind: "create" },
  "reference.started_from_library": { text: "You started a Learning document from one in the Library", kind: "create" },
  "reference.changed": { text: "You changed a Learning document", kind: "update" },
  "reference.draft_deleted": { text: "You deleted the draft of a Learning document", kind: "delete" },
  "reference.file_removed": { text: "You removed a file from a Learning document", kind: "delete" },
  "reference.published": { text: "You published a Learning document", kind: "update" },
  "reference.unpublished": { text: "You unpublished a Learning document", kind: "update" },
  "reference.removed": { text: "You moved a Learning document to the Trash", kind: "delete" },
  "reference.restored": { text: "You restored a Learning document", kind: "update" },
  "reference.deleted_for_good": { text: "You deleted a Learning document for good", kind: "delete" },
  "reference.asked_to_read": { text: "You asked people to read a Learning document", kind: "create" },
  "reference.stopped_asking": { text: "You stopped asking people to read a Learning document", kind: "update" },
  "entity.document_expiring": { text: "A corporate entity's document is about to expire", kind: "generic" },
  "entity.tax_obligation_overdue": { text: "A tax obligation is overdue", kind: "generic" },
  "entity.tax_obligation_reminder": { text: "A tax obligation is coming due", kind: "generic" },
  "event_type.approval_needed_set": { text: "You set whether an event needs approval", kind: "update" },
  "final_invoice.billed_at_real_cost": { text: "You billed charges at what they really cost", kind: "money" },
  "final_invoice.pricing_override": { text: "You gave a reason for an invoice that differs from its quotation", kind: "money", sensitive: true },
  "goods_received.sent_to_warehouse": { text: "You sent a goods receipt to the warehouse", kind: "send" },
  "goods_received.delivery_note": { text: "You chose the delivery note a goods receipt points to", kind: "update" },
  "delivery_note.let_through": { text: "You let a delivery note through before the steps of its file were done", kind: "approve", sensitive: true },
  "delivery_note.signed_copy_added": { text: "You added the signed copy of a delivery note", kind: "update" },
  "hr_contract.probation_ending": { text: "A probation period is ending", kind: "generic" },
  "inventory.moved": { text: "You moved stock", kind: "update" },
  "leave.adjusted": { text: "You adjusted a leave balance", kind: "update" },
  "mail.breakglass.read": { text: "You read a mailbox with emergency access", kind: "security", sensitive: true },
  "mailbox.handover": { text: "You handed over a mailbox", kind: "update" },
  "milestone.sla_breach_forecast": { text: "A milestone is forecast to miss its deadline", kind: "generic" },
  "qes.quota_low": { text: "Qualified signatures are running low", kind: "generic" },
  "quotation.accepted_in_portal": { text: "A client accepted a quotation in the portal", kind: "approve" },
  "quotation.accepted_on_link": { text: "A client accepted a quotation from its link", kind: "approve" },
  "quotation.created_from_costing": { text: "You created a quotation from a costing", kind: "create" },
  "quotation.declined_by_client": { text: "A client declined a quotation", kind: "reject" },
  "transit_order.refused": { text: "A client declined to sign a transit order", kind: "reject" },
  "quotation.shipment_answers": { text: "A client answered the shipment questions on a quotation", kind: "update" },
  "dossier.in_charge": { text: "You put somebody in charge of an operations file", kind: "update" },
  "dossier.report": { text: "You downloaded the report of an operations file", kind: "export" },
  "dossier.shipment_start": { text: "The client's shipment answers were put on an operations file", kind: "update" },
  "dossier.origin_unknown": { text: "The client does not know yet where the goods leave from", kind: "update" },
  "reconciliation.matcher_run": { text: "You ran the reconciliation matcher", kind: "update" },
  "reconciliation.settlement_due": { text: "A settlement fell due for a reconciliation", kind: "money" },
  "regie.unaged": { text: "You cleared the ageing of a cash advance", kind: "update" },
  "regie.write_off": { text: "You wrote off a cash advance", kind: "money" },
  "report.schedule.ran": { text: "A scheduled report ran", kind: "send" },
  "signature.cache.invalidated": { text: "The signature cache was cleared", kind: "update" },
  "site.document_withdrawn": { text: "You withdrew a document from the website", kind: "delete" },
  "quotation.deposit_asked": { text: "You set the deposit a pro forma asks for", kind: "update" },
  "quotation.approval_withdrawn": { text: "You withdrew a quotation from approval", kind: "update" },
  "client.account_opening": { text: "You sent an account opening application for approval", kind: "update" },
  // The form itself, and the two reminders: neither happened to a client.
  "client.application_form_created": { text: "You created a company's account opening form", kind: "create" },
  "client.application_form_published": { text: "You published a company's account opening form", kind: "update" },
  "client.application_form_updated": { text: "You changed the settings of an account opening form", kind: "update" },
  "client.application_link_rotated": { text: "You replaced the link of an account opening form", kind: "update" },
  "client.application_unsigned": { text: "An account opening application was not signed after a day", kind: "update" },
  "client.application_undecided": { text: "An account opening application waited more than two days", kind: "update" },
  "sop.new_version": { text: "You started a new version of an SOP", kind: "create" },
  // The first day and the last one: things that happen to a person, not to "you".
  "employee.started": { text: "An employee started work", kind: "update" },
  "employee.left": { text: "An employee left the company", kind: "update" },
  "training.attendee_left": { text: "An attendee left a training", kind: "update" },
  "reconciliation.statement_sent": { text: "You sent a reconciliation statement", kind: "send" },
  "task.offered": { text: "A task was sent to a team", kind: "update" },
  "task.taken": { text: "You took a task", kind: "update" },
  "task.waiting": { text: "A task waited with nobody on it", kind: "update" },
  "task.dependency_overridden": { text: "You overrode a task's dependency", kind: "update" },
  "transit_order.lodged": { text: "You lodged a transit order", kind: "send" },
  // The two papers of an operations file: their approval and their email, in
  // the same words as a quotation's.
  "transit_order.submitted": { text: "You sent a transit order for approval", kind: "send" },
  "transit_order.approval_rejected": { text: "You rejected a transit order", kind: "reject" },
  "transit_order.approval_withdrawn": { text: "You withdrew a transit order from approval", kind: "update" },
  "transit_order.corrected": { text: "You corrected a transit order, as a new version", kind: "update" },
  "transit_order.sent": { text: "You emailed a transit order", kind: "send" },
  "transit_order.mail_failed": { text: "A transit order email could not be sent", kind: "generic" },
  // The papers of what has already happened, sent by hand (SIG-08).
  "payment_receipt.submitted": { text: "You sent a payment receipt for approval", kind: "send" },
  "proforma_advance.submitted": { text: "You sent an advance receipt for approval", kind: "send" },
  "goods_received.submitted": { text: "You sent a goods received note for approval", kind: "send" },
  "grn.submitted": { text: "You sent a warehouse receipt for approval", kind: "send" },
  "cycle_count_sheet.submitted": { text: "You sent a stock count for approval", kind: "send" },
  "trip_sheet.submitted": { text: "You sent a trip sheet for approval", kind: "send" },
  "work_order.submitted": { text: "You sent a work order for approval", kind: "send" },
  "delivery_note.submitted": { text: "You sent a delivery note for approval", kind: "send" },
  "delivery_note.approval_rejected": { text: "You rejected a delivery note", kind: "reject" },
  "delivery_note.approval_withdrawn": { text: "You withdrew a delivery note from approval", kind: "update" },
  "delivery_note.corrected": { text: "You corrected a delivery note, as a new version", kind: "update" },
  "delivery_note.sent": { text: "You emailed a delivery note", kind: "send" },
  "delivery_note.mail_failed": { text: "A delivery note email could not be sent", kind: "generic" },
  "delivery_note.refused": { text: "A client declined to sign a delivery note", kind: "reject" },
  "delivery_note.delivered": { text: "You recorded the delivery of a delivery note's goods", kind: "approve" },
  "advance.aged_unjustified": { text: "An advance has gone unjustified for too long", kind: "generic" },
  "appraisal.self_rated": { text: "You completed a self-assessment for an appraisal", kind: "update" },
  "auth.2fa_frequency_changed": { text: "You changed how often two-factor authentication is asked", kind: "security", sensitive: true },
  "auth.token_refreshed": { text: "A sign-in token was refreshed", kind: "security" },
  "calendar_event.participant_responded": { text: "A participant responded to a calendar event", kind: "update" },
  "cash_request.partially_disbursed": { text: "You paid out part of a payment request", kind: "money" },
  "payment_request.source_paid": { text: "You paid a record through a payment request", kind: "money" },
  "cash_request.prepared": { text: "You prepared a payment request by approving what it pays", kind: "money" },
  "cash_request.cash_advance_set": { text: "You changed whether a payment request is a cash advance", kind: "money" },
  // Outflows (TRX-50): a label on the report, never the ledger.
  "outflow.reclassified": { text: "You moved an outflow to another family", kind: "money" },
  "client.bank_revealed": { text: "You revealed a client's bank details", kind: "security", sensitive: true },
  "supplier.bank_revealed": { text: "You revealed a supplier's bank details", kind: "security", sensitive: true },
  "comms.call_ended": { text: "A call ended", kind: "generic" },
  "comms.call_records_erased": { text: "You erased call records", kind: "delete", sensitive: true },
  "comms.call_started": { text: "You started a call", kind: "create" },
  "comms.call_recording_on": { text: "You turned on recording during a call", kind: "update" },
  "comms.call_person_added": { text: "You added a person to a group call", kind: "update" },
  "comms.call_person_removed": { text: "You removed a person from a group call", kind: "update" },
  "comms.call_host_changed": { text: "The host of a group call changed", kind: "generic" },
  "comms.call_summary_drafted": { text: "A call summary was drafted", kind: "create" },
  "comms.call_transcribed": { text: "A call was transcribed", kind: "update" },
  "comms.call_transcription_failed": { text: "A call transcription failed", kind: "generic" },
  "comms.channel_renamed": { text: "You renamed a channel", kind: "update" },
  "comms.member_added": { text: "You added a member to a channel", kind: "update" },
  "company_profile.share_opened": { text: "A shared company profile was opened", kind: "view" },
  "contact_enquiry.response_failed": { text: "A reply to an enquiry could not be sent", kind: "generic" },
  "currency.base_rebased": { text: "You changed the base currency", kind: "update", sensitive: true },
  "document_signature.scanned_returned": { text: "A signed paper copy was scanned back in", kind: "update" },
  "document_signature.signing_paused": { text: "You paused the signing of a document", kind: "update" },
  "document_signature.stale_detected": { text: "A signature request went stale", kind: "generic" },
  "document_signature.window.signed": { text: "You signed a document in a signing window", kind: "approve" },
  "meeting.dictation_failed": { text: "A meeting dictation could not be transcribed", kind: "generic" },
  "meeting.dictation_queued": { text: "A meeting dictation was queued", kind: "update" },
  "meeting.dictation_transcribed": { text: "A meeting dictation was transcribed", kind: "update" },
  "meeting.discovery_captured": { text: "You captured discovery notes in a meeting", kind: "update" },
  "qes.envelope_completed": { text: "A qualified signature envelope was completed", kind: "approve" },
  "qes.envelope_declined": { text: "A qualified signature envelope was declined", kind: "reject" },
  "qes.envelope_failed": { text: "A qualified signature envelope failed", kind: "generic" },
  "quotation.accept_started": { text: "A client started accepting a quotation", kind: "update" },
  "quotation.decline_started": { text: "A client started declining a quotation", kind: "update" },
  "quotation.mail_failed": { text: "A quotation email could not be sent", kind: "generic" },
  "reconciliation.proof_owed": { text: "A proof is owed for a reconciliation", kind: "generic" },
  "reconciliation.unaccounted_mapped": { text: "You matched unaccounted spend to a costing line", kind: "update" },
  "salary_advance.evidence_attached": { text: "You attached evidence to a salary advance", kind: "update" },
  "service_type_web.media_added": { text: "You added media to a service type's web page", kind: "update" },
  "service_type_web.profile_unpublished": { text: "You unpublished a service type's web page", kind: "delete" },
  "training.attendance_settled": { text: "You settled the attendance of a training", kind: "update" },
  "training.attendee_joined": { text: "An attendee joined a training", kind: "update" },
  "treasury_account.primary_set": { text: "You made a treasury account the primary one", kind: "update" },
  "treasury_account.verification_invalidated": { text: "A treasury account's verification was cleared", kind: "security" },
  "portal.onboarding_template_step_added": { text: "You added a step to the portal onboarding template", kind: "update" },
  "outbound.line_added": { text: "You added a line to an outbound shipment", kind: "update" },
  "payroll.arrears_recorded": { text: "You recorded arrears for the next payslip", kind: "money" },
  "payroll.arrears_withdrawn": { text: "You took back arrears promised on the next payslip", kind: "money" },
  "payroll.discarded": { text: "You discarded a payroll before it was submitted", kind: "delete" },
  "payroll.pay_list_exported": { text: "You opened a payroll's pay list", kind: "export" },
  "salary_advance.recovery_reversed": { text: "You gave back what a cancelled payroll had taken", kind: "money" },
  "payroll.config_saved": { text: "You saved the payroll settings", kind: "update" },
  "quote_request.stage_moved": { text: "You moved a quote request to another stage", kind: "update" },
  "vacancy.deleted_permanently": { text: "You deleted a vacancy for good", kind: "delete" },
  // A paper under its own name, and a status or a part said for what it is: the
  // rows are filed under another record, and the title named that one (25/12/2026).
  "leave_override.removed": { text: "You put an employee back on the standard leave days", kind: "update" },
  "leave_override.set": { text: "You set an employee's own leave days", kind: "update" },
  "session.killed@session": { text: "You ended a session", kind: "security" },
  "session.killed": { text: "You ended a user's sessions", kind: "security" },
  "app_user.email_signature.set": { text: "You set a user's email signature", kind: "update" },
  "credit_note.drafted": { text: "You drafted a credit note", kind: "create" },
  "credit_note.updated": { text: "You updated a credit note", kind: "update" },
  "bank_authorisation.submitted": { text: "You sent a bank letter for approval", kind: "send" },
  "bank_authorisation.issued": { text: "You issued a bank letter", kind: "create" },
  "bank_authorisation.rejected": { text: "You refused a bank letter", kind: "reject" },
  "dunning_letter.submitted": { text: "You sent a payment reminder for approval", kind: "send" },
  "dunning_letter.issued": { text: "You issued a payment reminder", kind: "create" },
  "dunning_letter.rejected": { text: "You refused a payment reminder", kind: "reject" },
  "credit_note.submitted": { text: "You sent a credit note for approval", kind: "send" },
  "credit_note.rejected": { text: "You sent back a credit note", kind: "reject" },
  "credit_note.posted": { text: "You posted a credit note", kind: "create" },
  "proforma.paid": { text: "You paid a proforma", kind: "money" },
  "deposit_invoice.issued": { text: "You asked a client for a deposit", kind: "create" },
  "deposit_invoice.cancelled": { text: "You cancelled a deposit invoice", kind: "delete" },
  "deposit.used_on_invoice": { text: "You recorded a deposit that was used on an invoice", kind: "money" },
  "deposit.taken_off_invoice": { text: "You took a deposit back off an invoice", kind: "money" },
  "service_type_field_set.created": { text: "You created a service type's form", kind: "create" },
  "service_type_field_set.published": { text: "You published a service type's form", kind: "create" },
  "comms.channel_created": { text: "You created a channel", kind: "create" },
  "document_signature.requested": { text: "You requested a signature on a document", kind: "create" },
  "document_signature.dispatched": { text: "You sent a signature request", kind: "send" },
  "document_signature.amended": { text: "A document changed while it was being signed", kind: "update" },
  "document_signature.completed": { text: "Everyone asked has signed a document", kind: "approve" },
  "document_signature.declined": { text: "A signer declined to sign a document", kind: "reject" },
  "document_signature.filed": { text: "A signed document was filed in the Library", kind: "approve" },
  "document_signature.replaced": { text: "You replaced a signed document with a corrected version", kind: "update" },
  "document_signature.voided": { text: "You voided a signature request", kind: "delete" },
  "document_signature.revoked": { text: "You revoked a signature", kind: "security" },
  "document_signature.printed": { text: "You printed a document to sign by hand", kind: "export" },
  "document_signature.reconciled": { text: "You matched a signed paper copy to its document", kind: "approve" },
  "document_signature.disowned": { text: "You disowned a signature", kind: "reject" },
  "document_signature.window.opened": { text: "You opened a signing window", kind: "create" },
  "document_signature.window.closed": { text: "You closed a signing window", kind: "update" },
  "document_signature.certificate_issued": { text: "You issued a signature certificate", kind: "create" },
  "document_signature.otp_verified": { text: "A signing code was checked", kind: "security" },
  "app_user.status.active": { text: "You reactivated a user", kind: "security" },
  "app_user.status.suspended": { text: "You suspended a user", kind: "security" },
  "entity.status.draft": { text: "You put a corporate entity back to draft", kind: "update" },
  "entity.status.pending_review": { text: "You sent a corporate entity for review", kind: "update" },
  "entity.status.active": { text: "You activated a corporate entity", kind: "create" },
  "entity.status.suspended": { text: "You suspended a corporate entity", kind: "update" },
  "entity.status.deactivated": { text: "You deactivated a corporate entity", kind: "delete" },
  "entity.status.archived": { text: "You archived a corporate entity", kind: "delete" },
  "dossier.status.open": { text: "You put an operations file back to open", kind: "update" },
  "dossier.status.in_progress": { text: "An operations file moved to in progress", kind: "update" },
  "dossier.status.on_hold": { text: "You put an operations file on hold", kind: "update" },
  "costing.submitted_for_approval": { text: "You sent a costing for approval", kind: "send" },
  // Written until 17/12/2026, when the validation step went: the older lines still read well.
  "costing.submitted_for_validation": { text: "You sent a costing for validation", kind: "send" },
  "costing.approved_locked": { text: "You approved a costing", kind: "approve" },
  "purchase_order.issued_locked": { text: "You issued a purchase order", kind: "create" },
  "purchase_order.approved_locked": { text: "You approved a purchase order", kind: "approve" },
  "purchase_order.rejected": { text: "You refused a purchase order", kind: "reject" },
  "purchase_order.partial": { text: "You paid part of a purchase order", kind: "money" },
  "purchase_request.ordered": { text: "A purchase request was ordered", kind: "update" },
  "attendance.auto_closed": { text: "A missing clock-out was added automatically", kind: "update" },
  "attendance.charges_changed": { text: "You changed the deductions for lateness and absence", kind: "update" },
  "attendance.clock_rules_changed": { text: "You changed the clock-in rules", kind: "update" },
  "attendance.bonus_rule_changed": { text: "You changed the attendance bonus", kind: "update" },
  "attendance.bonus_confirmed": { text: "You confirmed an attendance bonus", kind: "money" },
  "attendance.bonus_withdrawn": { text: "You took back an attendance bonus", kind: "update" },
  "attendance.location_attached": { text: "You added where a clock-in happened", kind: "update" },
  "attendance.reopened": { text: "You reopened an attendance record", kind: "update" },
  "attendance.reviewed": { text: "You reviewed an attendance record", kind: "approve" },
  "attendance.day_corrected": { text: "You corrected a day of attendance", kind: "update" },
  "attendance.day_correction_cleared": { text: "You took back the correction of a day of attendance", kind: "update" },
  "attendance.day_waived": { text: "You excused a day of attendance", kind: "update" },
  "attendance.day_upheld": { text: "You took back the excuse of a day of attendance", kind: "update" },
  "ai.vendor.rotated": { text: "You replaced an AI vendor's key", kind: "security" },
  "client.public_reference_consent.changed": { text: "You changed whether a client agrees to be named as a reference", kind: "update" },
  "compliance_flag.waived": { text: "You waived a compliance flag", kind: "approve" },
  "compliance_flag.waiver_revoked": { text: "You revoked the waiver of a compliance flag", kind: "update" },
  "dictionary_item.rate_superseded": { text: "You replaced a rate", kind: "update" },
  "email.thread.suggestion.rejected": { text: "You turned down a suggested link for an email", kind: "update" },
  "employee.avatar_from_passport": { text: "An employee's passport photo became their profile picture", kind: "update" },
  "mail.message.delete_blocked": { text: "Deleting an email was refused", kind: "security" },
  "mailbox.access.granted": { text: "You gave access to a mailbox", kind: "security" },
  "mailbox.access.revoked": { text: "You removed access to a mailbox", kind: "security" },
  "mailbox.limits.changed": { text: "You changed a mailbox's limits", kind: "update" },
  "media_reconciliation.site_media_orphan_swept": { text: "An unused website picture was cleaned up", kind: "delete" },
  "media_reconciliation.unlinked_scan_swept": { text: "A scan attached to no document was cleaned up", kind: "delete" },
  "milestone.template.activated": { text: "You activated a milestone template", kind: "create" },
  "milestone.template.published": { text: "You published a milestone template", kind: "create" },
  "part_added": { text: "You added a part to a work order", kind: "create" },
  "portal.onboarding_step_done": { text: "You ticked a client's onboarding step", kind: "update" },
  "portal.onboarding_step_undone": { text: "You unticked a client's onboarding step", kind: "update" },
  "salary_advance.written_off": { text: "You wrote off a salary advance", kind: "money" },
  "service_type_web.routing_updated": { text: "You changed where a service's quote requests go", kind: "update" },
  "signature.template.changed": { text: "You changed an email signature template", kind: "update" },
  "appearance.updated": { text: "You changed the appearance", kind: "update" },
  "login.updated": { text: "You changed the login screen", kind: "update" },
  "pwa.updated": { text: "You changed the App & PWA settings", kind: "update" },
  "extra_charge_rates.updated": { text: "You changed the extra-charge rates", kind: "update" },
  "dossier.extra_charges_saved": { text: "You changed the extra charges of an operations file", kind: "update" },
  "extra_charges.free_time_ending": { text: "The free time of an operations file was about to end", kind: "money" },
  "extra_charges.started": { text: "The extra charges of an operations file started", kind: "money" },
  "dossier.delivery_let_through": { text: "You let a delivery note of an operations file through before its steps were done", kind: "approve", sensitive: true },
  "dossier.containers_left_port": { text: "A delivery note recorded its containers as out of the port", kind: "update" },
  "portal.invite_defaults_changed": { text: "You changed the portal invitation settings", kind: "update" },
  // The word of the button that was pressed ("Decline", "Send Back", "End
  // Access"), and the thing by the name its screen gives it (26/12/2026).
  "client.application_started": { text: "You started an account opening application", kind: "create" },
  "client.application_sign_started": { text: "A signing code was sent for an account opening application", kind: "send" },
  // Written at the signature itself, which is what sends the form in.
  "client.application_submitted": { text: "You signed an account opening application", kind: "approve" },
  "client.application_returned": { text: "You sent back an account opening application for correction", kind: "update" },
  "client.application_approved": { text: "You approved an account opening application", kind: "approve" },
  "client.application_rejected": { text: "You declined an account opening application", kind: "reject" },
  "client.change_requested": { text: "You requested a change to a client's details", kind: "create" },
  "client.change_approved": { text: "You approved a change to a client's details", kind: "approve" },
  "client.change_rejected": { text: "You rejected a change to a client's details", kind: "reject" },
  "supplier.change_requested": { text: "You requested a change to a supplier's details", kind: "create" },
  "supplier.change_approved": { text: "You approved a change to a supplier's details", kind: "approve" },
  "supplier.change_rejected": { text: "You rejected a change to a supplier's details", kind: "reject" },
  "hr_sanction.rejected": { text: "You declined an HR sanction", kind: "reject" },
  "quotation.approval_rejected": { text: "You rejected a quotation sent for approval", kind: "reject" },
  "quotation.share_revoked": { text: "You revoked a quotation's link", kind: "security" },
  "costing.unlock_requested": { text: "You requested the unlock of a costing", kind: "create" },
  "costing.unlock_denied": { text: "You refused to unlock a costing", kind: "reject" },
  "costing.version_proposed": { text: "You proposed a new version of a costing", kind: "create" },
  "costing.version_approved": { text: "You approved a new version of a costing", kind: "approve" },
  "costing.version_rejected": { text: "You refused a new version of a costing", kind: "reject" },
  "purchase_order.unlock_requested": { text: "You requested the unlock of a purchase order", kind: "create" },
  "purchase_order.unlock_denied": { text: "You denied the unlock of a purchase order", kind: "reject" },
  "costing_request.requested": { text: "You requested a costing", kind: "create" },
  "costing_request.started": { text: "You started work on a costing request", kind: "update" },
  "cash_request.draft": { text: "You sent a payment request back to draft", kind: "update" },
  "cash_request.justification_submitted": { text: "You submitted the justification of a payment request", kind: "send" },
  "cash_request.justification_returned": { text: "You sent back the justification of a payment request", kind: "update" },
  "regie.claim_submitted": { text: "You submitted a declaration on a cash advance", kind: "send" },
  "regie.claim_confirmed": { text: "You confirmed a declaration on a cash advance", kind: "approve" },
  "regie.claim_returned": { text: "You sent back a declaration on a cash advance", kind: "update" },
  "payroll.run_created": { text: "You created a payroll run", kind: "create" },
  "payroll.run_reopened": { text: "You reopened a payroll run", kind: "update" },
  "payroll.advance_requested": { text: "You requested a salary advance", kind: "money" },
  "payroll.advance_request_approved": { text: "You approved a salary advance request", kind: "approve" },
  "payroll.advance_request_declined": { text: "You declined a salary advance request", kind: "reject" },
  "payroll.advance_request_cancelled": { text: "You withdrew a salary advance request", kind: "delete" },
  "employee.documents_requested": { text: "You requested documents from an employee", kind: "send" },
  "employee.documents_request_cancelled": { text: "You cancelled a request for an employee's documents", kind: "delete" },
  "employee.documents_link_created": { text: "You created a link for an employee to send documents", kind: "create" },
  "employee.papers_settings_changed": { text: "You changed the list of documents required from employees", kind: "update" },
  "candidate.documents_requested": { text: "You requested documents from a candidate", kind: "send" },
  "candidate.document_added": { text: "You added a document to a candidate's file", kind: "create" },
  "candidate.document_removed": { text: "You removed a document from a candidate's file", kind: "delete" },
  "candidate.access_granted": { text: "You gave access to a candidate's file", kind: "security" },
  "candidate.access_revoked": { text: "You ended access to a candidate's file", kind: "security" },
  "candidate.template_changed": { text: "You changed an email template for candidates", kind: "update" },
  "compliance.documents_requested": { text: "You requested compliance documents", kind: "send" },
  "compliance.documents_chased": { text: "You sent a reminder for compliance documents", kind: "send" },
  "compliance.document_approved": { text: "You approved a compliance document", kind: "approve" },
  "portal.access_granted": { text: "You gave access to the portal", kind: "security" },
  "portal.access_revoked": { text: "You removed access to the portal", kind: "security" },
  "portal.team_role_changed": { text: "You changed what a person may see in the portal", kind: "security" },
  "portal.onboarding_template_step_changed": { text: "You changed a step of the portal onboarding template", kind: "update" },
  // An invoice is in the portal once it is posted: this shares its documents.
  "invoice_package.approved": { text: "You approved an invoice's supporting bills", kind: "approve" },
  "invoice_package.bill_added": { text: "You added a bill to an invoice charge", kind: "create" },
  "invoice_package.bill_changed": { text: "You changed a supporting bill of an invoice", kind: "update" },
  "invoice_package.bill_removed": { text: "You took a bill off an invoice charge", kind: "delete" },
  "invoice_package.mail_failed": { text: "An invoice and its supporting bills could not be emailed", kind: "generic" },
  "invoice_package.reason_given": { text: "You wrote why an invoice charge has no bill", kind: "update" },
  "invoice_package.rejected": { text: "You sent back an invoice's supporting bills", kind: "reject" },
  "invoice_package.sent": { text: "You sent an invoice with its supporting bills to the client", kind: "send" },
  "invoice_package.submitted": { text: "You sent an invoice's supporting bills for approval", kind: "send" },
  "invoice_package.withdrawn": { text: "You withdrew an invoice's supporting bills from approval", kind: "update" },
  "invoice_bundle.published": { text: "You shared an invoice's supporting documents with the client", kind: "send" },
  "invoice_bundle.withdrawn": { text: "You stopped sharing an invoice's supporting documents", kind: "update" },
  // Nobody answered, or it was declined or lost. A call that ended is "comms.call_ended".
  "comms.call_closed": { text: "A call did not go through", kind: "generic" },
  "app_user.avatar_removed": { text: "You removed a user's avatar", kind: "update" },
  "entity.letterhead_updated": { text: "You updated the letterhead of a corporate entity", kind: "update" },
  "entity.ops_reference_prefix_changed": { text: "You changed a corporate entity's operations reference prefix", kind: "update" },
  "entity_address.created": { text: "You added an address to a corporate entity", kind: "create" },
  "inbound.qa_changed": { text: "You changed the quality check of an inbound shipment", kind: "update" },
  "meeting.discovery_prompt_changed": { text: "You changed a client discovery question", kind: "update" },
  "milestone.committed_date_changed": { text: "You changed an operations file's promised delivery date", kind: "update" },
  "milestone.stage_renamed": { text: "You renamed a stage of a milestone template", kind: "update" },
  "numbering.scheme.updated": { text: "You updated a document numbering scheme", kind: "update" },
  "signature_box.updated": { text: "You changed which signature boxes a document prints", kind: "update" },
  "numbering.start.set": { text: "You set the first number of a document numbering scheme", kind: "update" },
  "onboarding.template_changed": { text: "You changed an onboarding template", kind: "update" },
  "reconciliation.document_rendered": { text: "You generated the document of a reconciliation", kind: "create" },
  "role.kpi_changed": { text: "You changed a role's KPIs", kind: "update" },
  "talent_pool.created": { text: "You added a person to the talent pool", kind: "create" },
  "talent_pool.updated": { text: "You updated a person's entry in the talent pool", kind: "update" },
  "talent_pool.archived": { text: "You removed a person from the talent pool", kind: "delete" },
  "training.requirement_changed": { text: "You changed a training requirement", kind: "update" },
  "treasury_account.document_trashed": { text: "You moved a document of a treasury account to the Trash", kind: "delete" },
  "treasury_transfer.slip_attached": { text: "You attached the slip to a treasury transfer", kind: "update" },
  "vacancy.cover_updated": { text: "You updated the cover of a vacancy", kind: "update" },
  "service_type_web.faq_updated": { text: "You updated the FAQ of a website service", kind: "update" },
  "service_type_web.group_created": { text: "You created a pillar of website services", kind: "create" },
  "service_type_web.group_updated": { text: "You updated a pillar of website services", kind: "update" },
  "service_type_web.group_deleted": { text: "You deleted a pillar of website services", kind: "delete" },
  "service_type_web.members_updated": { text: "You updated the service types behind a website service", kind: "update" },
  "service_type_web.related_updated": { text: "You updated the related services of a website service", kind: "update" },
  "service_type_web.profile_created": { text: "You created a service type's web page", kind: "create" },
  "service_type_web.profile_updated": { text: "You updated a service type's web page", kind: "update" },
  "service_type_web.profile_published": { text: "You published a service type's web page", kind: "create" },
  "site.about_updated": { text: "You updated the website's About page", kind: "update" },
  "site.ai_profile_updated": { text: "You updated the website's AI profile", kind: "update" },
  "site.careers_updated": { text: "You updated the website's Careers page", kind: "update" },
  "site.entity_story_updated": { text: "You updated a corporate entity's public story", kind: "update" },
  "site.social_updated": { text: "You updated the website's social links", kind: "update" },
  "site.switches_updated": { text: "You updated the website's options", kind: "update" },
  "site.theme_updated": { text: "You updated the website's theme", kind: "update" },
};

// God-Mode is always sensitive and always says the same thing at the
// coarsest granularity, so a prefix match (not an exact match) covers the
// whole family (godmode.purge, godmode.something_new_someone_adds_later).
// @french:keep the English half: lib/audit-action.ts says it in French
function godmodeSpecial(
  action: string,
): { text: string; kind: Kind; sensitive: boolean } | null {
  if (action.startsWith("godmode.")) {
    return {
      text: "You ran a God-Mode action",
      kind: "security",
      sensitive: true,
    };
  }
  // The AI orchestrator writes `ai.action.<action key>` when a person confirms
  // an action the assistant proposed. The key names the action in words.
  if (action.startsWith("ai.action.")) {
    const what = action.slice("ai.action.".length).replace(/[._]/g, " ").trim();
    return {
      text: what ? `You confirmed a Praxis AI action: ${what}` : "You confirmed a Praxis AI action",
      kind: "approve",
      sensitive: false,
    };
  }
  return null;
}

// ── Layer 2: verb table ──────────────────────────────────────────────────
//
// The past-tense verb and a kind. Handles both bare verbs ("create") and the
// already-past forms services emit ("created", "posted") — the emit
// convention is inconsistent enough (see `grep -rn "action:" src/modules/`)
// that recognising both is easier than fixing every call site.

// @french:keep the English half: lib/audit-action.ts says it in French
const VERBS: Record<string, { past: string; kind: Kind }> = {
  create: { past: "created", kind: "create" },
  created: { past: "created", kind: "create" },
  post: { past: "posted", kind: "create" },
  posted: { past: "posted", kind: "create" },
  update: { past: "updated", kind: "update" },
  updated: { past: "updated", kind: "update" },
  edit: { past: "edited", kind: "update" },
  edited: { past: "edited", kind: "update" },
  archive: { past: "archived", kind: "delete" },
  archived: { past: "archived", kind: "delete" },
  delete: { past: "deleted", kind: "delete" },
  deleted: { past: "deleted", kind: "delete" },
  restore: { past: "restored", kind: "create" },
  restored: { past: "restored", kind: "create" },
  approve: { past: "approved", kind: "approve" },
  approved: { past: "approved", kind: "approve" },
  reject: { past: "rejected", kind: "reject" },
  rejected: { past: "rejected", kind: "reject" },
  send: { past: "sent", kind: "send" },
  sent: { past: "sent", kind: "send" },
  export: { past: "exported", kind: "export" },
  exported: { past: "exported", kind: "export" },
  grant: { past: "granted", kind: "security" },
  granted: { past: "granted", kind: "security" },
  revoke: { past: "revoked", kind: "security" },
  revoked: { past: "revoked", kind: "security" },
  view: { past: "viewed", kind: "view" },
  viewed: { past: "viewed", kind: "view" },
  login: { past: "signed in", kind: "security" },
  logout: { past: "signed out", kind: "security" },
  // Money-flavoured verbs — 'posted' the accounting verb is above; these are
  // the payment/receipt half.
  paid: { past: "paid", kind: "money" },
  received: { past: "received", kind: "money" },
  refunded: { past: "refunded", kind: "money" },
  // Doc/lock lifecycle
  locked: { past: "locked", kind: "update" },
  unlocked: { past: "unlocked", kind: "update" },
  activated: { past: "activated", kind: "create" },
  deactivated: { past: "deactivated", kind: "delete" },
  signed_off: { past: "signed off", kind: "approve" },
  published: { past: "published", kind: "create" },
  triaged: { past: "triaged", kind: "update" },
  converted: { past: "converted", kind: "create" },
  // party-lifecycle.service.js (client/supplier hard-block gate) and
  // marketing_campaign.service.js (campaign_sender.verified) — generic here
  // rather than one-off SPECIALS because the noun comes straight out of
  // entity_ref/NOUN_ARTICLE ("a client", "a supplier", "a campaign sender").
  verified: { past: "verified", kind: "approve" },
  blocked: { past: "blocked", kind: "security" },
  unblocked: { past: "unblocked", kind: "update" },
  // Bare "changed" — 'role.changed' and 'ai.feature.changed' both end in a
  // plain "changed" segment. The far more common "<field>_changed" shape
  // (vehicle.status_changed, entity.structure_changed, …) is NOT this — see
  // the dedicated composition below, since "status_changed" as a whole is
  // not a key in this table.
  changed: { past: "changed", kind: "update" },
  // Every other verb the server writes (lead check, 10/12/2026). A past with
  // "{n}" places the object inside it: "moved a client document to the Trash".
  accepted: { past: "accepted", kind: "approve" },
  acknowledged: { past: "acknowledged", kind: "update" },
  added: { past: "added", kind: "create" },
  adjusted: { past: "adjusted", kind: "update" },
  advanced: { past: "advanced", kind: "update" },
  allocated: { past: "allocated", kind: "money" },
  amended: { past: "amended", kind: "update" },
  answered: { past: "answered", kind: "send" },
  assigned: { past: "assigned", kind: "update" },
  attested: { past: "attested", kind: "approve" },
  bound: { past: "linked", kind: "update" },
  built: { past: "built", kind: "create" },
  cancelled: { past: "cancelled", kind: "delete" },
  canceled: { past: "cancelled", kind: "delete" },
  closed: { past: "closed", kind: "update" },
  completed: { past: "completed", kind: "approve" },
  computed: { past: "computed", kind: "update" },
  confirmed: { past: "confirmed", kind: "approve" },
  declined: { past: "declined", kind: "reject" },
  decided: { past: "decided on", kind: "approve" },
  delivered: { past: "delivered", kind: "update" },
  depreciated: { past: "depreciated", kind: "money" },
  discarded: { past: "discarded", kind: "delete" },
  disbursed: { past: "paid out", kind: "money" },
  disconnected: { past: "disconnected", kind: "delete" },
  disowned: { past: "disowned", kind: "reject" },
  dispatched: { past: "dispatched", kind: "send" },
  disposed: { past: "disposed of", kind: "delete" },
  disputed: { past: "disputed", kind: "reject" },
  drafted: { past: "drafted", kind: "create" },
  emailed: { past: "emailed", kind: "send" },
  emptied: { past: "emptied", kind: "delete" },
  filed: { past: "filed", kind: "update" },
  generated: { past: "generated", kind: "create" },
  ignored: { past: "set aside", kind: "update" },
  imported: { past: "imported", kind: "create" },
  invalidated: { past: "cleared", kind: "update" },
  issued: { past: "issued", kind: "create" },
  justified: { past: "justified", kind: "update" },
  killed: { past: "ended", kind: "security" },
  lifted: { past: "lifted", kind: "update" },
  lost: { past: "marked {n} as lost", kind: "reject" },
  mailed: { past: "emailed", kind: "send" },
  matched: { past: "matched", kind: "update" },
  merged: { past: "merged", kind: "update" },
  moved: { past: "moved", kind: "update" },
  normalized: { past: "cleaned up", kind: "update" },
  nudged: { past: "nudged", kind: "send" },
  opened: { past: "opened", kind: "create" },
  overridden: { past: "overrode", kind: "security" },
  pinged: { past: "pinged", kind: "send" },
  pinned: { past: "pinned", kind: "update" },
  printed: { past: "printed", kind: "export" },
  queried: { past: "queried", kind: "update" },
  quoted: { past: "quoted", kind: "money" },
  raised: { past: "raised", kind: "create" },
  ran: { past: "ran", kind: "update" },
  reached: { past: "reached", kind: "update" },
  reactivated: { past: "reactivated", kind: "create" },
  read: { past: "read", kind: "view" },
  rebaselined: { past: "re-planned", kind: "update" },
  reconciled: { past: "reconciled", kind: "money" },
  recoded: { past: "recoded", kind: "update" },
  recorded: { past: "recorded", kind: "create" },
  recovered: { past: "recovered", kind: "money" },
  refreshed: { past: "refreshed", kind: "update" },
  registered: { past: "registered", kind: "create" },
  released: { past: "released", kind: "update" },
  reminded: { past: "sent a reminder for", kind: "send" },
  removed: { past: "removed", kind: "delete" },
  rendered: { past: "generated", kind: "create" },
  renewed: { past: "renewed", kind: "update" },
  reopened: { past: "reopened", kind: "update" },
  repaid: { past: "repaid", kind: "money" },
  replaced: { past: "replaced", kind: "update" },
  replied: { past: "replied to", kind: "send" },
  requested: { past: "requested", kind: "create" },
  rescheduled: { past: "rescheduled", kind: "update" },
  reset: { past: "reset", kind: "security" },
  resolved: { past: "resolved", kind: "approve" },
  responded: { past: "responded to", kind: "send" },
  retired: { past: "retired", kind: "update" },
  reversed: { past: "reversed", kind: "update" },
  reviewed: { past: "reviewed", kind: "approve" },
  revised: { past: "revised", kind: "update" },
  priced: { past: "priced", kind: "update" },
  rotated: { past: "rotated", kind: "security" },
  saved: { past: "saved", kind: "update" },
  scanned: { past: "scanned", kind: "view" },
  set: { past: "set", kind: "update" },
  settled: { past: "settled", kind: "money" },
  shared: { past: "shared", kind: "send" },
  signed: { past: "signed", kind: "approve" },
  started: { past: "started", kind: "update" },
  submitted: { past: "submitted", kind: "send" },
  superseded: { past: "replaced", kind: "update" },
  synced: { past: "synced", kind: "update" },
  toggled: { past: "switched", kind: "update" },
  trashed: { past: "moved {n} to the Trash", kind: "delete" },
  unbound: { past: "unlinked", kind: "update" },
  unpinned: { past: "unpinned", kind: "update" },
  unpublished: { past: "unpublished", kind: "delete" },
  unshared: { past: "stopped sharing", kind: "update" },
  unverified: { past: "removed the verification from", kind: "update" },
  validated: { past: "validated", kind: "approve" },
  voided: { past: "voided", kind: "delete" },
  waived: { past: "waived", kind: "approve" },
  warned: { past: "warned about", kind: "generic" },
  withdrawn: { past: "withdrew", kind: "delete" },
  won: { past: "marked {n} as won", kind: "approve" },
};

// States a scheduler records about a record. "{n}" is the noun.
// @french:keep the English half: lib/audit-action.ts says it in French
const STATES: Record<string, string> = {
  expiring: "{n} is about to expire",
  expired: "{n} expired",
  overdue: "{n} is overdue",
  at_risk: "{n} is at risk",
  reminder_due: "a reminder is due on {n}",
};

// ── Nouns from entity_ref ────────────────────────────────────────────────
//
// The article ("a"/"an") is bundled with the noun so grammar is one lookup:
// splitting on the first vowel produces "a apple" bugs the first time
// someone adds an entity called `attendance`. Enumerated on purpose — an
// unknown entity_ref type falls through to the generic phrasing below.

// @french:keep the English half: lib/audit-action.ts says it in French
const NOUN_ARTICLE: Record<string, string> = {
  final_invoice: "an invoice",
  proforma: "a proforma",
  deposit_invoice: "a deposit invoice",
  invoice: "an invoice",
  sales_order: "an order",
  purchase_order: "a purchase order",
  purchase_request: "a purchase request",
  role: "a role",
  permission: "a permission",
  app_user: "a user",
  user: "a user",
  dossier: "an operations file",
  vehicle: "a vehicle",
  driver: "a driver",
  journal_entry: "a journal entry",
  payment: "a payment",
  receipt: "a receipt",
  client: "a client",
  lead: "a lead",
  quote: "a quotation",
  quotation: "a quotation",
  proposal: "a proposal",
  opportunity: "an opportunity",
  meeting: "a meeting",
  campaign: "a campaign",
  success_story: "a success story",
  contact_enquiry: "an enquiry",
  partnership_request: "a partnership request",
  supplier: "a supplier",
  supplier_invoice: "a supplier invoice",
  employee: "an employee",
  attendance: "an attendance record",
  work_site: "a work site",
  costing: "a costing",
  credit_note: "a credit note",
  bank_authorisation: "a bank letter",
  dunning_letter: "a payment reminder",
  soft_delete: "a soft-deleted record",
  access_review: "an access review",
  access_review_entry: "a review entry",
  setting: "a setting",
  numbering: "a numbering scheme",
  signature_box: "a document's signature boxes",
  entity: "a corporate entity",
  vacancy: "a vacancy",
  capability: "a capability",
  work_order: "a work order",
  hr_contract: "an HR contract",
  training: "a training",
  incident: "an incident",
  equipment: "a piece of equipment",
  inventory: "an inventory record",
  fleet_dispatch: "a dispatch",
  ai_feature: "an AI feature",
  ai_vendor: "an AI vendor",
  ai_grant: "an AI grant",
  ai_budget: "the AI budget",
  comms_message: "a message",
  comms_group: "a channel",
  channel: "a channel",
  campaign_sender: "a campaign sender",
  fx: "an exchange rate",
  account: "an account",
  treasury_account: "a treasury account",
  payment_gateway: "a payment gateway",
  tax_code: "a tax code",
  tax_jurisdiction: "a tax jurisdiction",
  expense_rate: "an expense rate",
  // The vault's own tables read as what a person calls them: a document, not
  // "a document vault" (Audit Log review, 10/12/2026).
  document: "a document",
  document_vault: "a document",
  reference: "a Learning document",
  document_signature: "a signature",
  signature_request: "a signature request",
  compliance_flag: "a compliance flag",
  client_document: "a client document",
  supplier_document: "a supplier document",
  approval: "an approval",
  workflow: "an approval chain",
  task: "a task",
  milestone: "a milestone",
  audit_room: "the auditor data room",
  breakglass: "a mailbox",
  business_hours: "the business hours",
  holidays: "the holidays",
  hr_query: "an HR query",
  hr_sanction: "an HR sanction",
  journal: "a journal entry",
  ocr: "a scanned document",
  q_ticket: "a client query",
  qes: "qualified signatures",
  regie: "a cash advance",
  sop: "an SOP",
  rate: "an exchange rate",
  thread: "an email thread",
  tile: "a dashboard tile",
  schedule: "a report schedule",
  window: "a signing window",
  cache: "the signature cache",
  license: "a driving licence",
  insurance: "a vehicle's insurance",
  visite_technique: "a vehicle's roadworthiness test",
  usage: "AI usage",
  vendor: "an AI vendor",
  budget: "the AI budget",
  catalogue: "a mail catalogue entry",
  domain: "a mail domain",
  folder: "a mail folder",
  send_point: "a send point",
  guardrail: "a mail guardrail",
  mailbox: "a mailbox",
  email_connection: "a mailbox",
  goods_received: "a goods receipt",
  bank_statement: "a bank statement",
  bank_statement_line: "a bank statement line",
  cash_count: "a cash count",
  cash_count_sheet: "a cash count",
  payment_receipt: "a payment receipt",
  proforma_advance: "an advance receipt",
  grn: "a warehouse receipt",
  cycle_count_sheet: "a stock count",
  trip_sheet: "a trip sheet",
  bank_reconciliation: "a bank reconciliation",
  reconciliation_statement: "a file's reconciliation",
  cash_request: "a payment request",
  advance: "an advance",
  salary_advance: "a salary advance",
  transit_order: "a transit order",
  delivery_note: "a delivery note",
  tax_declaration: "a tax declaration",
  tax_obligation: "a tax obligation",
  statement_profile: "a statement profile",
  signature_mark: "a signature mark",
  email_signature: "an email signature",
  company_seal: "the company seal",
  company_profile: "the company profile",
  onboarding: "an onboarding",
  margin_simulation: "a margin simulation",
  quote_request: "a quote request",
  reconciliation: "a reconciliation",
  working_calendar: "the working calendar",
  public_holiday: "a public holiday",
  workflow_step: "an approval chain step",
  service_type_field: "a service type field",
  service_type: "a service type",
  dictionary_item: "a dictionary item",
  payment_proof: "a payment proof",
  leave_allowance: "a leave allowance",
  event_type: "an event type",
  invoice_bundle: "an invoice bundle",
  invoice_package: "an invoice's supporting bills",
  appraisal: "an appraisal",
  appraisal_review: "an appraisal review",
  asset: "an asset",
  insight: "an insight",
  report: "a report",
  session: "a session",
  debt: "a loan",
  debt_engagement: "a loan",
  debt_repayment: "a loan repayment",
  debt_change: "a penalty or a new rate on a loan",
  debt_party: "a lender or borrower",
  cost: "a cost",
  period: "an accounting period",
  payroll: "a payroll",
  currency: "a currency",
  cycle_count: "a stock count",
  calendar_event: "a calendar event",
  client_request: "a client request",
  client_message: "a client message",
  // Control's security events (16/12/2026): the Record column read "Iam role"
  // and "User capability".
  iam_role: "a role",
  user_capability: "a person's access",
  // Records whose key is not the word a person knows (26/12/2026).
  appraisal_cycle: "an appraisal round",
  audit_ledger: "an Audit Log entry",
  candidate: "a candidate",
  dictionary_ref: "a dictionary list value",
  fuel_log: "a fuel log entry",
  geo_place: "a place",
  hr_device: "a clock-in device",
  hr_rule: "a house rule",
  inbound: "an inbound shipment",
  kpi_target: "a KPI target",
  kpi_template: "a KPI template",
  master_config: "the fields of client or supplier records",
  outbound: "an outbound shipment",
  rate_provider: "a carrier or authority",
  scope: "a branch or department",
  site: "the website",
  sla_policy: "a response target",
  sop_onboarding: "a procedure",
  vehicle_compliance: "a vehicle compliance document",
};

/** "document_vault" → "Document", for a Record column with no record name: the noun without its article. */
// @french:keep the English half: lib/audit-action.ts says it in French
export function recordNounEn(type: string | null | undefined): string | null {
  const n = type ? NOUN_ARTICLE[type.toLowerCase()] : null;
  if (!n) return null;
  const bare = n.replace(/^(an?|the) /, "");
  return bare.charAt(0).toUpperCase() + bare.slice(1);
}

/**
 * Extract the entity type from `entity_ref` (e.g. "sales_order:UUID" → "sales_order").
 * Returns null when the ref is empty or has no ":" separator (e.g. an opaque
 * string ref) — the generic phrasing takes over from there.
 */
function refType(entityRef: string | null | undefined): string | null {
  if (!entityRef) return null;
  const i = entityRef.indexOf(":");
  if (i === -1) return null;
  const t = entityRef.slice(0, i).toLowerCase();
  return t || null;
}

/** Look up "a foo" for an entity_ref type. */
function nounFromRef(entityRef: string | null | undefined): string | null {
  const t = refType(entityRef);
  return t ? NOUN_ARTICLE[t] || null : null;
}

/**
 * Fallback noun when neither NOUN_ARTICLE nor entity_ref covers it: derive
 * from the middle segment of the action key. "sales.opportunity.stage_moved"
 * → "opportunity" (via ARTICLE_FOR + spacing).
 */
function ARTICLE_FOR(word: string): string {
  return /^[aeiou]/i.test(word) ? "an" : "a";
}

/**
 * "<object>_<verb>": the small word between the object and its record. It was
 * always "on" ("Removed a member on a channel"). The object's own word comes
 * first ("a claim on", "an interview with"), then the verb's ("added to",
 * "removed from"), then "of" for a plural, which is part of the record ("the
 * sections of a quotation"). "On" is what is left: a blockage on a task.
 */
const OBJECT_PREPOSITION: Record<string, string> = {
  applicant: "for",
  draft: "of",
  feedback: "on",
  interview: "with",
  match: "in",
  "posting review": "of",
  receipt: "for",
};
const VERB_PREPOSITION: Record<string, string> = {
  added: "to",
  appended: "to",
  attached: "to",
  linked: "to",
  uploaded: "to",
  imported: "into",
  inserted: "into",
  accepted: "from",
  deleted: "from",
  received: "from",
  rejected: "from",
  removed: "from",
  generated: "for",
  proposed: "for",
  suggested: "for",
  recorded: "in",
  calibrated: "of",
  cleared: "of",
  updated: "of",
  verified: "of",
};

function prepositionFor(object: string, verb: string, record: string): string {
  const said = OBJECT_PREPOSITION[object] ?? VERB_PREPOSITION[verb] ?? (object.endsWith("s") ? "of" : "on");
  // A page is updated ON the website, though it is deleted FROM it.
  return said === "of" && record === NOUN_ARTICLE.site ? "on" : said;
}

/** Objects English does not count one by one: "a feedback", "a media". */
const OBJECT_PHRASE: Record<string, string> = {
  feedback: "feedback",
  media: "a media file",
};

/**
 * The main entry point. Given a ledger row, return the sentence to render
 * and the kind for the tint.
 *
 * The returned `sensitive` mirrors any special that flagged sensitivity — but
 * the caller should OR it with `row.is_sensitive` (the server's own flag) so
 * the badge appears whenever EITHER side wants it to. That way a per-row
 * server override (a break-glass grant, say) still shows even if the humaniser
 * doesn't know the specific action key.
 */
// @french:keep the English half: lib/audit-action.ts says it in French
export function humanize(row: AuditFeedRow): {
  text: string;
  kind: Kind;
  sensitive: boolean;
} {
  const action = String(row.action || "").trim();

  // 1. Godmode.* always wins — the action family is defined by prefix.
  const gm = godmodeSpecial(action);
  if (gm) return gm;

  // 2. Exact-match special.
  // "<action>@<kind of record>" first: "session.killed" ends every session of a
  // user, or one session when the row is about one.
  const special = SPECIALS[`${action}@${refType(row.entity_ref)}`] || SPECIALS[action];
  if (special) {
    const resolved =
      typeof special === "function" ? special(row.metadata || null) : special;
    return {
      text: resolved.text,
      kind: resolved.kind,
      sensitive: resolved.sensitive === true,
    };
  }

  // 3. Verb + noun.
  const parts = action.split(".").filter(Boolean);
  const lastSeg = parts[parts.length - 1] || "";
  const midSeg = parts.length >= 2 ? parts[parts.length - 2] : null;

  const verb = VERBS[lastSeg.toLowerCase()];
  const noun =
    nounFromRef(row.entity_ref) ||
    (midSeg ? NOUN_ARTICLE[midSeg.toLowerCase()] : null);

  // A past with "{n}" places the object inside it ("moved {n} to the Trash").
  const say = (past: string, object: string) =>
    past.includes("{n}") ? `You ${past.replace("{n}", object)}` : `You ${past} ${object}`;

  if (verb && noun) {
    return {
      text: say(verb.past, noun),
      kind: verb.kind,
      sensitive: false,
    };
  }
  if (verb) {
    // No object we can name — either no entity_ref and no mid segment, or a
    // ref we don't have a friendly noun for. Read the mid segment as a noun
    // fallback ("You created a lead" for `sales.lead.created` even without
    // `lead` in NOUN_ARTICLE, via ARTICLE_FOR spacing).
    const fallbackNoun = midSeg
      ? `${ARTICLE_FOR(midSeg)} ${midSeg.replace(/_/g, " ")}`
      : null;
    return {
      text: say(verb.past, fallbackNoun || "something"),
      kind: verb.kind,
      sensitive: false,
    };
  }

  // 3a. A state the system records about a record, not something a person
  // did: "A document is about to expire", "A milestone is overdue". These are
  // written by schedulers, so the sentence has no "You".
  const state = STATES[lastSeg.toLowerCase()];
  if (state) {
    const stateNoun =
      nounFromRef(row.entity_ref) ||
      (midSeg ? NOUN_ARTICLE[midSeg.toLowerCase()] : null) ||
      (midSeg ? `${ARTICLE_FOR(midSeg)} ${midSeg.replace(/_/g, " ")}` : "a record");
    const text = state.replace("{n}", stateNoun);
    return { text: text.charAt(0).toUpperCase() + text.slice(1), kind: "generic", sensitive: false };
  }

  // 3a'. "<field>_set": "client.account_manager_set" reads "You set a
  // client's account manager", the same shape as "<field>_changed" below.
  const setMatch = /^(.+)_set$/.exec(lastSeg.toLowerCase());
  if (setMatch) {
    const field = setMatch[1].replace(/_/g, " ");
    const setNoun =
      nounFromRef(row.entity_ref) ||
      (midSeg ? NOUN_ARTICLE[midSeg.toLowerCase()] : null) ||
      (midSeg ? `${ARTICLE_FOR(midSeg)} ${midSeg.replace(/_/g, " ")}` : null);
    return {
      text: setNoun ? `You set ${setNoun}'s ${field}` : `You set the ${field}`,
      kind: "update",
      sensitive: false,
    };
  }

  // 3b. "<field>_changed" — e.g. "vehicle.status_changed",
  // "entity.structure_changed", "party.bank_account_changed",
  // "inventory.state_changed". VERBS is an exact-match lookup on the whole
  // last segment, so it can't split this shape into a verb at all (grep
  // `_changed"` across src/modules/*.events.js — a dozen-plus call sites use
  // it). Rather than let every one of those fall to the generic "You did
  // status changed on a vehicle", pull the field name back out and read it
  // as "You changed <noun>'s <field>".
  const changedMatch = /^(.+)_changed$/.exec(lastSeg.toLowerCase());
  if (changedMatch) {
    const field = changedMatch[1].replace(/_/g, " ");
    const changedNoun =
      nounFromRef(row.entity_ref) ||
      (midSeg ? NOUN_ARTICLE[midSeg.toLowerCase()] : null) ||
      (midSeg ? `${ARTICLE_FOR(midSeg)} ${midSeg.replace(/_/g, " ")}` : null);
    return {
      text: changedNoun
        ? `You changed ${changedNoun}'s ${field}`
        : `You changed the ${field}`,
      kind: "update",
      sensitive: false,
    };
  }

  // 3c. "<object>_<past verb>" — e.g. "task.blockage_raised",
  // "dossier.containers_replaced", "dossier.draft_started". The whole last
  // segment is not a verb VERBS knows, so these fell to the generic layer and
  // Today read "You did blockage raised on a task" (live QA, 08/12/2026).
  // Split the object back out: "You raised a blockage on a task". A plural
  // object takes "the" ("You replaced the containers of an operations file").
  // Only with a domain segment: a bare unknown key stays on the generic layer.
  const objectVerb = midSeg ? /^([a-z][a-z_]*?)_([a-z]+ed)$/.exec(lastSeg.toLowerCase()) : null;
  if (objectVerb) {
    const object = objectVerb[1].replace(/_/g, " ");
    const pastVerb = objectVerb[2];
    const objectPhrase = OBJECT_PHRASE[object] ?? (object.endsWith("s") ? `the ${object}` : `${ARTICLE_FOR(object)} ${object}`);
    const onNoun =
      nounFromRef(row.entity_ref) ||
      (midSeg ? NOUN_ARTICLE[midSeg.toLowerCase()] : null) ||
      (midSeg ? `${ARTICLE_FOR(midSeg)} ${midSeg.replace(/_/g, " ")}` : null);
    return {
      text: onNoun
        ? `You ${pastVerb} ${objectPhrase} ${prepositionFor(object, pastVerb, onNoun)} ${onNoun}`
        : `You ${pastVerb} ${objectPhrase}`,
      kind: "update",
      sensitive: false,
    };
  }

  // 4. Generic fallback — "You did <verb> on <a/an object>".
  const readableVerb = (lastSeg || "did something").replace(/_/g, " ");
  const readableNoun =
    nounFromRef(row.entity_ref) ||
    (midSeg ? `${ARTICLE_FOR(midSeg)} ${midSeg.replace(/_/g, " ")}` : null);
  return {
    text: readableNoun
      ? `You did ${readableVerb} on ${readableNoun}`
      : `You did ${readableVerb}`,
    kind: "generic",
    sensitive: false,
  };
}
