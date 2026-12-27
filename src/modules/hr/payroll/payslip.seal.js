/**
 * The payslip's two seals (14820).
 *
 *   ISSUED        whoever validates the run, on every payslip in it, in their
 *                 own name and with the company seal. Applied at Validate and
 *                 Post, never at Approve: an approved run can still be
 *                 rejected, and a sealed payslip for a month that was never
 *                 paid is a document that lies.
 *   ACKNOWLEDGED  the employee, on their own payslip, with Apply My Signature,
 *                 from the link in the email that carried it. It prints in the
 *                 "Reçu par le salarié" box.
 *
 * ── WHY THE ISSUING SEAL IS BEST-EFFORT ────────────────────────────────────
 *
 * The cash request's rule (cash_request.service `seal()`), for its reason: the
 * decision is the business fact and the seal is its evidence. A validator who
 * has not been given their company's seal, or has not drawn a signature yet,
 * still validates the month; the payslips go out unsealed and the run page
 * says why. Refusing to post a payroll over a missing image would put the
 * salaries behind a settings screen.
 *
 * Each payslip is sealed inside its own savepoint, so one that fails (a
 * payslip whose data cannot be loaded) neither aborts the transaction the
 * validation is in nor stops the others.
 *
 * ── ONE CONFIRMATION FOR THE RUN ───────────────────────────────────────────
 *
 * The validator confirms once (passkey, password or code), against the run's
 * first payslip, and that confirmation stands for every payslip in the run:
 * it is the same person, the same click and the same decision. Each seal
 * records the assurance that confirmation reached. With no confirmation (the
 * AI, an older client) the seals are applied on the session, as the cash
 * request's hand-offs are.
 */
"use strict";
const { AppError } = require("../../../utils/errors");
const { logger } = require("../../../config/logger");

const DOC_TYPE = "PAYSLIP";
const ISSUED = "ISSUED";
const ACKNOWLEDGED = "ACKNOWLEDGED";
const refOf = (itemId) => `payslip:${itemId}`;

/**
 * Run `fn` so that a failure inside it rolls back only its own writes. Outside
 * a transaction there is nothing to roll back to, and the savepoint is skipped.
 */
async function isolated(client, fn) {
  let saved = false;
  try {
    await client.query("SAVEPOINT payslip_seal");
    saved = true;
  } catch (err) {
    // 25P01: not in a transaction block. Anything else is a real failure.
    if (!err || err.code !== "25P01") throw err;
  }
  try {
    const out = await fn();
    if (saved) await client.query("RELEASE SAVEPOINT payslip_seal");
    return out;
  } catch (err) {
    if (saved) await client.query("ROLLBACK TO SAVEPOINT payslip_seal");
    throw err;
  }
}

/**
 * Settle the validator's confirmation BEFORE the run moves. A wrong password
 * is the person's answer, not a seal failure: it refuses the validation and
 * they try again, exactly as a wrong code does on a cash request approval.
 */
async function settleForRun(client, { runId, actor, proof }) {
  if (!proof) return null;
  const { rows } = await client.query(
    "SELECT payroll_run_item_id FROM payroll_run_item WHERE payroll_run_id = $1 ORDER BY payroll_run_item_id LIMIT 1",
    [runId],
  );
  if (!rows[0]) return null;
  const signingProof = require("../../vault/document_signature/signing-proof.service");
  return signingProof.settle(client, { actor, docType: DOC_TYPE, entityRef: refOf(rows[0].payroll_run_item_id), proof });
}

/**
 * Seal every payslip of a run, in the validator's name. Returns what happened,
 * for the run page: `{ sealed, failed, reason }`, `reason` being the code of
 * the first failure (most often COMPANY_SEAL_REQUIRED).
 */
async function sealRun(client, { runId, actor = {}, marks = null, settled = null }) {
  const out = { sealed: 0, failed: 0, reason: null };
  if (!actor.user_id) return out;
  const signatures = require("../../vault/document_signature/document_signature.service");
  const templateSvc = require("../../documents/template/template.service");
  const { rows: items } = await client.query(
    "SELECT payroll_run_item_id FROM payroll_run_item WHERE payroll_run_id = $1 ORDER BY payroll_run_item_id",
    [runId],
  );
  const own = Boolean(marks && marks.signature && marks.signature.image);
  for (let i = 0; i < items.length; i += 1) {
    const id = items[i].payroll_run_item_id;
    try {
      await isolated(client, async () => {
        const rec = await templateSvc.loadRecord(client, DOC_TYPE, id);
        await signatures.signInternal(client, {
          entityRef: refOf(id), docType: DOC_TYPE, signReason: ISSUED, actor,
          doc: rec ? rec.data : null,
          // The first seal opens the validator's signing window, as any
          // confirmed signature does; the rest stand on the same confirmation.
          settled: settled ? (i === 0 ? settled : { ...settled, opensWindow: null }) : null,
          silent: !settled,
          // The run is locked while it is validated (payroll.service setStatus).
          held: true,
          marks,
          applyMySignature: own,
          // The company seal comes with the person's own marks. Validated with
          // none (the AI), the seals are the session's, with no images, as
          // every automatic seal is (document_signature resolveMarks).
          addCompanySeal: Boolean(marks),
          // Validating again after a re-open seals afresh rather than beside.
          supersedeStep: true,
        });
      });
      out.sealed += 1;
    } catch (err) {
      out.failed += 1;
      if (!out.reason) out.reason = (err && err.code) || "SEAL_FAILED";
      logger.error(
        { err, entity_ref: refOf(id), doc_type: DOC_TYPE },
        "payslip could not be sealed at validation; the run is validated, the payslip is not sealed",
      );
    }
  }
  return out;
}

/**
 * The employee confirms they received their payslip: their own signature, in
 * the employee box, reason ACKNOWLEDGED. Only their own payslip, only once the
 * run has been validated, and once.
 */
async function acknowledge(client, { runItemId, actor = {}, marks = null, proof = null, ip = null, userAgent = null }) {
  const employeeId = actor.employee_id;
  if (!employeeId) throw new AppError("NO_EMPLOYEE", "No employee record on this account", 422);
  const { rows } = await client.query(
    `SELECT pri.payroll_run_item_id, pr.status
       FROM payroll_run_item pri
       JOIN payroll_run pr ON pr.payroll_run_id = pri.payroll_run_id
      WHERE pri.payroll_run_item_id = $1 AND pri.employee_id = $2`,
    [runItemId, employeeId],
  );
  const item = rows[0];
  if (!item) throw new AppError("NOT_FOUND", "No such payslip for you", 404);
  if (!["VALIDATED", "DISBURSED"].includes(item.status)) {
    throw new AppError("PAYSLIP_NOT_ISSUED", "This payslip has not been issued yet.", 422);
  }
  const { rows: done } = await client.query(
    `SELECT 1 FROM document_signature
      WHERE entity_ref = $1 AND sign_reason = $2 AND signer_user_id = $3 AND revoked_at IS NULL
      LIMIT 1`,
    [refOf(runItemId), ACKNOWLEDGED, actor.user_id],
  );
  if (done.length) throw new AppError("ALREADY_ACKNOWLEDGED", "You have already confirmed receipt of this payslip.", 409);

  const signingProof = require("../../vault/document_signature/signing-proof.service");
  const signatures = require("../../vault/document_signature/document_signature.service");
  const templateSvc = require("../../documents/template/template.service");
  const rec = await templateSvc.loadRecord(client, DOC_TYPE, runItemId);
  const doc = rec ? rec.data : null;
  const settled = await signingProof.settle(client, { actor, docType: DOC_TYPE, entityRef: refOf(runItemId), doc, proof });
  return signatures.signInternal(client, {
    entityRef: refOf(runItemId), docType: DOC_TYPE, signReason: ACKNOWLEDGED, actor, doc,
    settled, marks, applyMySignature: true, receipt: true, ip, userAgent,
  });
}

/**
 * The run was cancelled before it was paid: none of its payslips is valid any
 * more. The seals are withdrawn, not deleted, so a copy somebody downloaded
 * verifies as withdrawn, with the reason.
 */
async function withdrawForRun(client, { itemIds = [], reason, actor = {} }) {
  const signatures = require("../../vault/document_signature/document_signature.service");
  for (const id of itemIds) await signatures.supersedeAll(client, { entityRef: refOf(id), actor, reason });
}

module.exports = { sealRun, settleForRun, withdrawForRun, acknowledge, isolated, ISSUED, ACKNOWLEDGED, refOf };
