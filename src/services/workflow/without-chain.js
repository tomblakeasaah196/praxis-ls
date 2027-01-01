/**
 * What becomes of a record when no approval chain decides it.
 *
 * The Approval Chains screen used to say one thing for all of them: with no
 * steps "nothing waits", and a switched-off event "goes through with nobody
 * checking it". For a payment request, an order or a payroll that is not what
 * happens: `executor.start` is called there with a `fallback`, so the record is
 * put to whoever may approve in its register, on the Approvals list. Whoever
 * switched such a chain off was told a payment now left unchecked, or believed
 * an approval was gone when it was not (tracker ACC-13).
 *
 *   ASKED    whoever may approve in the record's register is asked instead;
 *   GENERAL  one kind of payment request, which follows the general chain of
 *            its step when it has none of its own (`chainEvent`);
 *   POSTER   nobody can be asked, so whoever may approve it posts it (a credit
 *            note: `NOBODY_APPROVES`);
 *   PASSES   nobody is asked: it goes through as it stands.
 *
 * The facts live where each record is submitted. `tests/unit/without-chain.test.js`
 * reads those files and fails when one gains or loses its fallback.
 */
"use strict";

const ASKED = new Set([
  "disbursal.requested",
  "disbursal.validated",
  "costing.submitted",
  "debt.engaged",
  "payroll.submitted",
  "po.issued",
  "pr.submitted",
  "supplier_invoice.matched",
  "treasury_transfer.submitted",
  // Not a fallback: every leave and mission request is put to HR in any case.
  "leave_allowance.created",
]);

/** Asked as well, but only while the register needs approval: switched off, the
 *  change is made at once (`approvalNeeded`, `startDecision`). */
const ASKED_WHILE_NEEDED = new Set([
  "client.account_opening",
  "client.change_requested",
  "corporate_entity.change_requested",
  "supplier.change_requested",
  "treasury_account.change_requested",
]);

const POSTER = new Set(["credit_note.submitted"]);

const KIND_OF_PAYMENT = /^disbursal\.(requested|validated)\../;

/**
 * @param {string} eventTypeKey
 * @returns {{ no_chain: string, not_needed: string }} what happens while its
 *   chain is missing, empty or off, and once it "needs no approval".
 */
function withoutChain(eventTypeKey) {
  const key = String(eventTypeKey);
  const both = (outcome) => ({ no_chain: outcome, not_needed: outcome });
  if (KIND_OF_PAYMENT.test(key)) return both("GENERAL");
  if (ASKED.has(key)) return both("ASKED");
  if (ASKED_WHILE_NEEDED.has(key)) return { no_chain: "ASKED", not_needed: "PASSES" };
  if (POSTER.has(key)) return both("POSTER");
  return both("PASSES");
}

module.exports = { withoutChain, ASKED, ASKED_WHILE_NEEDED, POSTER };
