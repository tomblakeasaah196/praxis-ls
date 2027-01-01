/**
 * One receipt as its own page shows it (APP-51): the money and the invoices it
 * paid, and where the approval of its paper stands (SIG-08). The money counts
 * whatever is answered; only the paper waits.
 */
"use strict";
const service = require("./smart_receivables.service");
const factPapers = require("../../vault/document_signature/fact-papers");

async function get(client, id) {
  const receipt = await service.get(client, id);
  return receipt && { ...receipt, paper: await factPapers.standing(client, "PAYMENT_RECEIPT", id) };
}

module.exports = { get };
