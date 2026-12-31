/**
 * One purchase request as its own page shows it (APP-51): who asked and what it
 * comes to, what of it was ordered, and why it was refused.
 */
"use strict";
const service = require("./purchase_request.service");
const repo = require("./purchase_request.repo");
const { refusalOf } = require("../../../services/workflow/refusal");

const ref = (id) => "purchase_request:" + id;

/**
 * `scopeIds` is the part of the company the reader is held to, as on the list,
 * or null for all of it. Outside it, one request is still theirs to read when
 * they asked for it, when it waits for them (`decides`), or when they answered
 * it. For anybody else it answers null, as if there were none.
 */
async function get(client, id, { scopeIds = null, userId = null, decides = false } = {}) {
  const pr = await service.get(client, id);
  if (!pr) return null;
  if (scopeIds && pr.scope_id && !scopeIds.includes(pr.scope_id) && !decides && !(await repo.tookPart(client, id, userId))) return null;
  return {
    ...pr,
    ref: pr.doc_number || null,
    asked_by: await repo.askedBy(client, id),
    total: pr.lines.reduce((sum, l) => sum + l.qty * l.unit_price, 0),
    refusal: pr.status === "REJECTED" ? await refusalOf(client, ref(id)) : null,
  };
}

module.exports = { get };
