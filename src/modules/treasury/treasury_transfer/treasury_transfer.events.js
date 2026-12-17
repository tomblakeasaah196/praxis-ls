"use strict";
/** Treasury transfers (MOD-82, Transact restructure §7.2): audited and emitted under the module. */
module.exports = {
  MODULE: "MOD-82",
  DRAFTED: "treasury_transfer.drafted",
  UPDATED: "treasury_transfer.updated",
  // The approvable event (15550): the maker-checker chain binds here.
  SUBMITTED: "treasury_transfer.submitted",
  APPROVED: "treasury_transfer.approved",
  REJECTED: "treasury_transfer.rejected",
  REOPENED: "treasury_transfer.reopened",
  SENT: "treasury_transfer.sent",
  RECEIVED: "treasury_transfer.received",
  CANCELLED: "treasury_transfer.cancelled",
  SLIP_ATTACHED: "treasury_transfer.slip_attached",
};
