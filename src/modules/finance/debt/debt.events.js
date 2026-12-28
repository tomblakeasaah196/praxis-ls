"use strict";
/** Loans and bank credits (MOD-53): audited and emitted under the module. */
module.exports = {
  MODULE: "MOD-53",
  CREATED: "debt.created",
  UPDATED: "debt.updated",
  // The approvable event (9100, 16101): a loan recorded, or corrected, waits on its chain.
  ENGAGED: "debt.engaged",
  APPROVED: "debt.approved",
  REJECTED: "debt.rejected",
  CANCELLED: "debt.cancelled",
  // The money moved: it came in, or a loan we grant was paid out.
  DRAWDOWN: "debt.drawdown",
  UNDONE: "debt.drawdown_undone",
  REPAID: "debt.repaid",
  SETTLED: "debt.settled",
  TABLE: "debt.table_changed",
  FILES: "debt.files_changed",
  REMINDERS: "debt.reminders_changed",
  PARTY_UPDATED: "debt.party_updated",
};
