"use strict";
// Event keys emitted by the supporting bills of an invoice (seeded in 16041).
module.exports = {
  MODULE: "MOD-51",
  PREFIX: "invoice_package",
  SUBMITTED: "invoice_package.submitted",
  SENT: "invoice_package.sent",
  // Trail only: nobody is alerted to them.
  BILL_ADDED: "invoice_package.bill_added",
  BILL_CHANGED: "invoice_package.bill_changed",
  BILL_REMOVED: "invoice_package.bill_removed",
  REASON_GIVEN: "invoice_package.reason_given",
  WITHDRAWN: "invoice_package.withdrawn",
  APPROVED: "invoice_package.approved",
  REJECTED: "invoice_package.rejected",
  MAIL_FAILED: "invoice_package.mail_failed",
};
