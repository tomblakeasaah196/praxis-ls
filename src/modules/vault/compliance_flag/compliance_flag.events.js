"use strict";
// Compliance Checker (MOD-65). Runs rule checks and raises compliance_flag rows.
module.exports = {
  MODULE: "MOD-65",
  RAISED: "compliance_flag.raised",
  RESOLVED: "compliance_flag.resolved",
  WAIVED: "compliance_flag.waived",
  WAIVER_REVOKED: "compliance_flag.waiver_revoked",
  DOCS_REQUESTED: "compliance.documents_requested",
  DOCS_RECEIVED: "compliance.documents_received",
  DOC_APPROVED: "compliance.document_approved",
  DOC_SENT_BACK: "compliance.document_sent_back",
  EMAIL_PAPER_MATCHED: "client.email_paper_matched",
  EMAIL_PAPER_DISMISSED: "client.email_paper_dismissed",
};
