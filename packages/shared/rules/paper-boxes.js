"use strict";

/**
 * What every paper prints to be signed, and the number it goes by (SIG-08,
 * owner decisions, 29/12/2026: "we just tick the boxes, and it shows the
 * signature boxes. This part manages just the display of signature boxes on
 * documents, not the way they sign"; "bring all documents to have a numbering").
 *
 * One list, read by the screen that offers the ticks (Settings, Numbering &
 * Signatures) and by the server that prints the paper.
 *
 *   boxes    the boxes a paper has: `ours` is every box of the company's own
 *            people, `theirs` the box of whoever else signs it, a client, a
 *            supplier, an employee.
 *   locked   the paper is worth nothing without its signature: a contract, a
 *            receipt for cash, a letter a bank acts on. Its boxes always print.
 *   series   the numbering series it takes its number from.
 *   follows  no series of its own: it prints another paper's number, or the
 *            number of the record it reports on.
 *   onceSigned  their box is not on the paper until they sign it.
 *
 * A box that is off takes nothing from what was signed: the paper still prints
 * the code that proves it.
 */
const GROUPS = Object.freeze(["Sales and Billing", "Purchasing", "Operations", "Warehouse and Fleet", "Treasury", "People"]);

const ours = Object.freeze(["ours"]);
const both = Object.freeze(["ours", "theirs"]);

const PAPERS = Object.freeze([
  { type: "QUOTATION", group: "Sales and Billing", series: "MOD-27", boxes: both },
  { type: "PRO_FORMA", group: "Sales and Billing", follows: "QUOTATION", boxes: ours },
  { type: "DEPOSIT_INVOICE", group: "Sales and Billing", series: "MOD-50-DI", boxes: ours },
  { type: "PROFORMA_ADVANCE", group: "Sales and Billing", series: "MOD-50", boxes: both },
  { type: "FINAL_INVOICE", group: "Sales and Billing", series: "MOD-51", boxes: both },
  { type: "CREDIT_NOTE", group: "Sales and Billing", series: "MOD-51-CN", boxes: both },
  { type: "PAYMENT_RECEIPT", group: "Sales and Billing", series: "MOD-52", boxes: ours },
  { type: "DUNNING_LETTER", group: "Sales and Billing", series: "MOD-52-REL", boxes: ours },
  { type: "ACCOUNT_OPENING", group: "Sales and Billing", boxes: both, locked: true },

  { type: "PURCHASE_REQUEST", group: "Purchasing", series: "MOD-62", boxes: ours },
  { type: "PURCHASE_ORDER", group: "Purchasing", series: "MOD-60", boxes: both, onceSigned: true },
  { type: "GOODS_RECEIVED", group: "Purchasing", series: "MOD-33", boxes: both },
  { type: "SUPPLIER_INVOICE", group: "Purchasing", series: "MOD-61", boxes: ours },

  { type: "COSTING", group: "Operations", series: "MOD-46", boxes: ours },
  { type: "TRANSIT_ORDER", group: "Operations", series: "MOD-30", boxes: both, locked: true },
  { type: "DELIVERY_NOTE", group: "Operations", series: "MOD-32", boxes: both, locked: true },
  { type: "RECONCILIATION_STATEMENT", group: "Operations", follows: "FILE", boxes: ours },

  { type: "GRN", group: "Warehouse and Fleet", series: "MOD-33-WH", boxes: ours },
  { type: "CYCLE_COUNT_SHEET", group: "Warehouse and Fleet", series: "MOD-38", boxes: ours },
  { type: "TRIP_SHEET", group: "Warehouse and Fleet", series: "MOD-42", boxes: ours },
  { type: "WORK_ORDER", group: "Warehouse and Fleet", series: "MOD-41", boxes: ours },

  { type: "CASH_REQUEST", group: "Treasury", series: "MOD-49", boxes: ours },
  { type: "CASH_PAYMENT_RECEIPT", group: "Treasury", follows: "CASH_REQUEST", boxes: both, locked: true },
  { type: "REGIE_ADVANCE", group: "Treasury", series: "MOD-49", boxes: both },
  { type: "BANK_RECONCILIATION", group: "Treasury", series: "MOD-09", boxes: ours },
  { type: "CASH_COUNT_SHEET", group: "Treasury", series: "MOD-09", boxes: ours },
  { type: "BANK_AUTHORISATION", group: "Treasury", series: "MOD-09-AUT", boxes: ours, locked: true },

  { type: "EMPLOYMENT_CONTRACT", group: "People", series: "MOD-12", boxes: both, locked: true },
  { type: "SALARY_ADVANCE_AGREEMENT", group: "People", series: "MOD-17-ADV", boxes: Object.freeze(["theirs"]), locked: true },
  { type: "PAYSLIP", group: "People", follows: "PAYROLL", boxes: both },
  { type: "SOP_DOCUMENT", group: "People", series: "MOD-16", boxes: ours, locked: true },
].map((paper) => Object.freeze(paper)));

const BY_TYPE = new Map(PAPERS.map((paper) => [paper.type, paper]));
const paperOf = (type) => BY_TYPE.get(type) || null;

/** Which boxes print: every one, unless the company took it off a paper that lets it. */
function shown(type, saved) {
  const paper = paperOf(type);
  const on = (side) => !paper || paper.locked === true || !saved || saved[side] !== false;
  return { ours: on("ours"), theirs: on("theirs") };
}

module.exports = { GROUPS, PAPERS, paperOf, shown };
