/**
 * One goods receipt as its own page shows it (APP-51): what it is about by name,
 * and where the approval of its paper stands (SIG-08). The goods count whatever
 * is answered; only the paper waits.
 */
"use strict";
const service = require("./goods_received.service");
const repo = require("./goods_received.repo");
const factPapers = require("../../vault/document_signature/fact-papers");

async function get(client, id) {
  const grn = await service.get(client, id);
  if (!grn) return null;
  return { ...grn, ref: grn.doc_number || null, ...(await repo.namesOf(client, id)), paper: await factPapers.standing(client, "GOODS_RECEIVED", id) };
}

module.exports = { get };
