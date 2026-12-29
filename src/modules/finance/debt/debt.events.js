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
  // Money a borrower paid back, or a debt settled without money: recorded by one, approved by another.
  BACK: "debt.repayment_recorded",
  BACK_REFUSED: "debt.repayment_refused",
  ASKED: "debt.payment_asked",
  // A penalty or a new rate: recorded by one, approved by another, and only then charged or changed.
  CHANGE: "debt.change_recorded",
  CHANGE_REFUSED: "debt.change_refused",
  PENALTY: "debt.penalty_charged",
  SETTLED: "debt.settled",
  // By itself, on the loan's day of the month; and a rate that changes from a day on.
  INTEREST: "debt.interest_charged",
  RATE: "debt.rate_changed",
  // To the people picked for the loan (debt.reminders.js).
  REMINDER: "debt.reminder",
  NOT_BOOKED: "debt.interest_not_booked",
  TABLE: "debt.table_changed",
  FILES: "debt.files_changed",
  REMINDERS: "debt.reminders_changed",
  PARTY_UPDATED: "debt.party_updated",
};
