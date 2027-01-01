/**
 * One invoice as its own page shows it (APP-51): the invoice and its lines, and
 * what only its list, its paper or its notifications said of it.
 */
"use strict";
const service = require("./final_invoice.service");
const repo = require("./final_invoice.repo");
const events = require("./final_invoice.events");
const executor = require("../../../services/workflow/executor");
const { refusalOf } = require("../../../services/workflow/refusal");

const ref = (id) => "invoice:" + id;

/**
 * What paid it. One posted before each deposit was kept beside its invoice
 * (15977) holds the amount alone: it is said, without a number.
 */
async function paymentsOf(client, id, paid) {
  const payments = await repo.paymentsOn(client, id);
  const unnamed = Math.round((Number(paid || 0) - payments.reduce((sum, p) => sum + p.amount, 0)) * 100) / 100;
  return unnamed > 0 ? [{ kind: "DEPOSIT", id: null, number: null, received_on: null, amount: unnamed }, ...payments] : payments;
}

/**
 * `refusal` is why it came back, while it is a draft again. `needs_approval`
 * says of a draft whether submitting it asks somebody, or posts it there and
 * then; the window that submits it counts its VAT, and has the last word.
 */
async function get(client, id) {
  const invoice = await service.get(client, id);
  if (!invoice) return null;
  const facts = await repo.pageFacts(client, id);
  const draft = invoice.status === "DRAFT";
  return {
    ...invoice, ...facts,
    payments: await paymentsOf(client, id, facts.paid),
    credit_notes: await repo.creditNotesOn(client, id),
    refusal: draft ? await refusalOf(client, ref(id)) : null,
    needs_approval: draft ? (await executor.chainDecides(client, events.ISSUED))(Number(facts.lines_ht) || 0) : null,
  };
}

module.exports = { get };
