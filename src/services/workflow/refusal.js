/**
 * What the approvals say of a record that has no column for it, for its own
 * page: whether a chain is deciding it, and why it came back when it was
 * refused. Read from the approvals themselves, so the page and the Approvals
 * list never tell two stories.
 */
"use strict";

/** The last word on it: a step that waits, or how the last round ended. Read when used: the signatures load the papers. */
const lastTask = (client, entityRef) => require("../../modules/vault/document_signature/fact-papers").lastTask(client, entityRef);

/**
 * Who refused it, when and why: `{ by, at, note }`. Null when the last answer
 * was not a refusal, or when it was sent again and waits. The caller asks it
 * only of a record that stands where a refusal leaves it.
 */
async function refusalOf(client, entityRef) {
  const last = await lastTask(client, entityRef);
  if (!last || last.status !== "REJECTED") return null;
  return { by: last.by || null, at: last.at || null, note: last.note || null };
}

/** Is an approval chain deciding it now? Then nobody decides it from its own page but through that chain. */
async function decidedByChain(client, entityRef) {
  const { rows } = await client.query(
    "SELECT 1 FROM approval_task WHERE entity_ref = $1 AND status = 'PENDING' AND workflow_id IS NOT NULL LIMIT 1",
    [entityRef],
  );
  return rows.length > 0;
}

module.exports = { refusalOf, decidedByChain };
