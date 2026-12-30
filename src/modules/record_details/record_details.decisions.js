/**
 * Who approved or posted a record, and when (owner, 30/12/2026): the act as the
 * audit trail writes it, and what the record must still be for it to stand. A
 * costing opened again to be corrected, or a quotation whose price changed after
 * its approval, is approved by nobody until somebody approves it again.
 *
 *   says     APPROVED or POSTED, the word the page puts before the day
 *   acts     the lines of the trail that record it
 *   to       where one line records every change of status, the status it went to
 *   stands   on the record's own row, in SQL
 *
 * A kind that is not here has no approval and no posting of its own. A paper the
 * approval rules let through without asking anybody has no such line, and says
 * nothing.
 */
"use strict";

const { receivedMoneySql } = require("../../shared/finance/receipts.sql");

const approved = (act, stands, to = null) => Object.freeze({ says: "APPROVED", acts: [].concat(act), stands, to });
const posted = (act, stands) => Object.freeze({ says: "POSTED", acts: [].concat(act), stands, to: null });
const isOneOf = (...statuses) => `status IN (${statuses.map((s) => `'${s}'`).join(", ")})`;

module.exports = Object.freeze({
  /* ── sales and operations ── */
  quotation: approved("quotation.approved", "approval_state = 'APPROVED'"),
  transit_order: approved("transit_order.approved", "approval_state = 'APPROVED'"),
  delivery_note: approved("delivery_note.approved", "approval_state = 'APPROVED'"),
  client_application: approved("client.application_approved", isOneOf("APPROVED")),

  /* ── costing and cash ── */
  // The next version of an approved costing is approved in its turn (15872).
  costing: approved(["costing.approved_locked", "costing.version_approved"], isOneOf("APPROVED_LOCKED", "UNLOCK_REQUESTED")),
  cash_request: approved("cash_request.approved", isOneOf("APPROVED", "PARTIALLY_DISBURSED", "DISBURSED", "CLOSED_SHORT", "JUSTIFIED")),
  treasury_transfer: approved("treasury_transfer.approved", isOneOf("APPROVED", "IN_TRANSIT", "RECEIVED")),

  /* ── procurement ── */
  purchase_request: approved("purchase_request.approved", isOneOf("APPROVED", "ORDERED")),
  purchase_order: approved("purchase_order.approved_locked", isOneOf("APPROVED_LOCKED", "UNLOCK_REQUESTED", "PARTIAL", "RECEIVED", "PAID", "CLOSED")),
  supplier_invoice: posted("supplier_invoice.posted", isOneOf("POSTED_LOCKED", "PAID")),

  /* ── finance ── */
  invoice: posted(["invoice.posted", "credit_note.posted"], isOneOf("POSTED_LOCKED")),
  // Reversed, its money never came, and only the books say so (INV-53).
  payment_receipt: posted("receipt.posted", receivedMoneySql("payment_receipt")),
  // An entry that takes another one back is posted under that name.
  journal_entry: posted(["journal.posted", "journal.reversed"], isOneOf("validated")),
  debt_engagement: approved("debt.approved", isOneOf("APPROVED", "ACTIVE", "SETTLED")),
  tax_declaration: approved("tax_declaration.approved", isOneOf("APPROVED", "FILED", "PAID")),

  /* ── people ── */
  leave_allowance: approved("leave_allowance.decided", isOneOf("APPROVED", "TAKEN"), "APPROVED"),
  payroll_run: approved("payroll.status_changed", isOneOf("APPROVED", "VALIDATED", "DISBURSED"), "APPROVED"),
  hr_sanction: approved("hr_sanction.approved", isOneOf("ACTIVE", "LIFTED", "ENDED")),
  salary_advance_request: approved("payroll.advance_request_approved", isOneOf("APPROVED")),
});
