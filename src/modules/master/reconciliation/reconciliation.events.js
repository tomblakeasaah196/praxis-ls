"use strict";
module.exports = {
  // Treasury › Reconciliation has its own grant since the Finance split
  // (platform 0148, tenant 15520 copied every MOD-09 row to it): the gate,
  // the audit and the Approvals list read MOD-83 (Transact restructure §7.3).
  MODULE: "MOD-83",
  // The documents keep the series they always had (token BR), so a
  // reconciliation or a count sheet does not restart its numbers.
  NUMBERING_MODULE: "MOD-09",
  PROFILE_CONFIRMED: "statement_profile.confirmed",
  PROFILE_SUPERSEDED: "statement_profile.superseded",
  STATEMENT_IMPORTED: "bank_statement.imported",
  STATEMENT_VALIDATED: "bank_statement.validated",
  STATEMENT_REJECTED: "bank_statement.rejected",
  MATCHER_RUN: "reconciliation.matcher_run",
  MATCH_CONFIRMED: "reconciliation.match_confirmed",
  MATCH_REJECTED: "reconciliation.match_rejected",
  LINE_IGNORED: "bank_statement_line.ignored",
  RECONCILIATION_BUILT: "reconciliation.built",
  RECONCILIATION_APPROVED: "reconciliation.approved",
  CASH_COUNT_RECORDED: "cash_count.recorded",
  CASH_COUNT_ATTESTED: "cash_count.attested",
  CASH_COUNT_APPROVED: "cash_count.approved",
  CASH_COUNT_CANCELLED: "cash_count.cancelled",
  DOCUMENT_RENDERED: "reconciliation.document_rendered",
};
