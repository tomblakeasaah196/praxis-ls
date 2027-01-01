/**
 * One approval, opened to be decided (owner decision D10, 31/12/2026; APP-52).
 *
 * The list gave a title and an amount, with Approve beside them: nobody saw the
 * paper they were approving. The Review window shows it, and reads the rest here:
 *
 *   ...the row     as the list has it: who asked, since when, how much, for whom
 *   paper          { doc_type, id } of the printed document, when it has one
 *                  AND this reader may open it (the rule of document-templates:
 *                  view on the module that owns the paper)
 *   paper_hidden   it has one and the reader may not open it: the window says so
 *   may_decide     the reader may answer it. Their own request is somebody
 *                  else's to answer, the CEO's excepted (APR-01)
 *   changes        what is new since the last version (approval-changes.js).
 *                  Amounts of the paper, so only for whoever may open it
 *   refused        the last refusal of the same record: { by, at, note }
 *   corrected      what its author changed since that refusal, for a costing
 *                  sent again (CST-39). Amounts too, so the same readers
 *   signature      approving signs the paper. `missing`: with no image of
 *                  their signature, only their name goes on it (SIG-26)
 *
 * Reachable by whoever the approval is for, with or without the right to open
 * the Approvals list: a line manager answers from Today. One that is not for the
 * reader does not exist for them.
 */
"use strict";

const { AppError } = require("../../utils/errors");
const { logger } = require("../../config/logger");
const identityCache = require("../../shared/cache/identity-cache");
const executor = require("../../services/workflow/executor");
const onApproved = require("../../services/workflow/on-approved");
const approverSigns = require("../vault/document_signature/approver-signs");
const { paperSignature } = require("../operations/_shared/paper-signature");
const { moduleKeyForDocType, alsoReadDocType } = require("../vault/document_vault/document_vault.types");
const { guarded } = require("../../shared/notifications/record-label");
const { changesOf, correctedOf } = require("./approval-changes");
const { mayDecide } = require("./approval-permission");
const { viewerOf } = require("./pending-approval");
const repo = require("./workflow.repo");

/** The printed paper of a record, by the prefix its approval goes by. */
const PAPER_OF = Object.freeze({
  ...Object.fromEntries([...approverSigns.PAPERS].map(([prefix, paper]) => [prefix, paper.docType])),
  quotation: "QUOTATION",
  costing: "COSTING",
  cash_request: "CASH_REQUEST",
  transit_order: "TRANSIT_ORDER",
  delivery_note: "DELIVERY_NOTE",
  supplier_invoice: "SUPPLIER_INVOICE",
  client_application: "ACCOUNT_OPENING",
});

function paperOf(entityRef) {
  const [prefix, id] = String(entityRef || "").split(":");
  return PAPER_OF[prefix] && id ? { doc_type: PAPER_OF[prefix], id } : null;
}

/** May this person open papers of this kind? As document-templates asks it. */
async function mayOpen(req, docType) {
  const user = req.user || {};
  if (user.is_ceo === true) return true;
  const modules = [moduleKeyForDocType(docType), ...alsoReadDocType(docType)].filter(Boolean);
  return req.identityDb(async (c) => {
    for (const module of modules) {
      const grants = await identityCache.getGrants(c, { role_ids: user.role_ids || [], module });
      if (grants.some((g) => g.can_read === true)) return true;
    }
    return false;
  });
}

/** Does a yes at this step end the chain, and does ending it sign the paper? */
async function signsNow(client, task, paper) {
  if (!paper || !task.workflow_id) return false;
  if (!onApproved.asksLast(task.entity_ref) && !approverSigns.signs(task.entity_ref)) return false;
  const steps = await executor.stepsOf(client, task.workflow_id);
  if (executor.nextStep(steps, Number(task.step_seq) || 0, task.amount_xaf)) return false;
  return paperSignature({ docType: paper.doc_type, prefix: paper.doc_type.toLowerCase() }).used(client);
}

/** The refusal this record came back from: what its approver asked to have changed. */
async function lastRefusal(client, task) {
  const { rows } = await client.query(
    `SELECT t.acted_at AS at, t.note, u.full_name AS by
       FROM approval_task t LEFT JOIN person_seen u ON u.user_id = t.acted_by
      WHERE t.entity_ref = $1 AND t.status = 'REJECTED' AND t.approval_task_id <> $2 AND t.acted_at < $3
      ORDER BY t.acted_at DESC LIMIT 1`,
    [task.entity_ref, task.approval_task_id, task.created_at],
  );
  return rows[0] || null;
}

/**
 * Everything around the paper is a help to whoever decides, never a condition:
 * a part that cannot be read is left out and logged, and the window opens.
 */
async function part(client, what, task, read) {
  return guarded(client, async () => {
    try {
      return await read();
    } catch (err) {
      logger.warn({ err, entity_ref: task.entity_ref }, `[approval-review] ${what} could not be read`);
      throw err;
    }
  });
}

/**
 * @param {object} req
 * @param {string} id        the approval
 * @param {function} decorate (client, rows, viewer) => the rows as the list shows them
 */
async function review(req, id, decorate) {
  const viewer = await viewerOf(req);
  const found = await req.tenantDb(async (c) => {
    const rows = await repo.listApprovals(c, { approval_task_id: id, limit: 1 }, viewer);
    return rows.length ? (await decorate(c, rows, viewer))[0] : null;
  });
  if (!found) throw new AppError("NOT_FOUND", "This approval is not waiting for you.", 404);

  const paper = paperOf(found.entity_ref);
  const opens = paper ? await mayOpen(req, paper.doc_type) : false;
  const own = Boolean(viewer.userId && String(found.raised_by || "") === String(viewer.userId));
  const more = await req.tenantDb(async (c) => ({
    changes: opens || !paper ? await part(c, "what changed", found, () => changesOf(c, found.entity_ref, paper && paper.doc_type)) : null,
    refused: await part(c, "the last refusal", found, () => lastRefusal(c, found)),
    corrected: opens ? await part(c, "what was corrected", found, () => correctedOf(c, found.entity_ref)) : null,
    signs: found.status === "PENDING" && Boolean(await part(c, "who signs", found, () => signsNow(c, found, paper))),
  }));
  return {
    ...found,
    paper: opens ? paper : null,
    paper_hidden: Boolean(paper && !opens),
    // The act route's own three questions, asked before the buttons are drawn.
    may_decide: found.status === "PENDING" && !found.decided_on_record && (!own || viewer.isCeo) && (await mayDecide(req, id)),
    changes: more.changes || null,
    refused: more.refused || null,
    corrected: more.corrected || null,
    signature: more.signs ? { missing: !(await hasSignature(req)) } : null,
  };
}

/** Their own signature is identity data, like the person. */
const hasSignature = (req) =>
  req.identityDb(async (c) => (await require("../vault/my_signature/my_signature.service").applyOptions(c, req.user.user_id)).has_signature);

module.exports = { PAPER_OF, paperOf, review };
