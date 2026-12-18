"use strict";
/**
 * The Account Opening Form B2B (15590): what it records.
 *
 * `APPROVAL_EVENT` is the approvable event its chain hangs on (seed 909916):
 * Control · Approval Chains shows it as "Account opening", under Clients.
 * The others are the application's own history, written to the event log and
 * the audit trail.
 */
module.exports = {
  MODULE: "MOD-03",
  APPROVAL_EVENT: "client.account_opening",
  STARTED: "client.application_started",
  SIGN_STARTED: "client.application_sign_started",
  SUBMITTED: "client.application_submitted",
  RETURNED: "client.application_returned",
  APPROVED: "client.application_approved",
  REJECTED: "client.application_rejected",
  FORM_CREATED: "client.application_form_created",
  FORM_UPDATED: "client.application_form_updated",
  LINK_ROTATED: "client.application_link_rotated",
};
