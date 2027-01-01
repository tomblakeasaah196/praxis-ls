/**
 * A signed paper of an operations file, corrected as its next version: the
 * transit order and the delivery note (SIG-01, owner decision D4 of 26/12/2026:
 * a signed paper is locked, a correction is a new version both sides sign again,
 * and the old one shows as replaced).
 *
 * The paper goes back to draft and keeps its NUMBER: what the client was told to
 * expect, and what customs were given, still names it. What was signed stays as
 * it was: its signatures and its signed file show as replaced on the check page,
 * and its open signing requests are cancelled (signed_paper.service `end`). The
 * corrected draft is approved and issued again like any other, and says
 * "Version 2" under its number.
 *
 * Nothing is copied to a second record: the file, the invoices and the stock
 * that name this paper go on naming it.
 */
"use strict";

const { audit, emitEvent } = require("../../../shared/events/emit");
const { atomically } = require("../../../shared/db/tx");
const { AppError } = require("../../../utils/errors");

// Read when used: the signature engine loads the paper back through its template.
const signedPaper = () => require("../../vault/document_signature/signed_paper.service");

/** What approval, issue and signature had written on it, for every paper: the next version earns them again. */
const AGAIN = {
  status: "DRAFT",
  approval_state: null, approval_note: null, approval_requested_at: null, approval_decided_at: null,
  issued_at: null, issued_by: null,
  // Whom it went to is kept: the next email starts from it.
  sent_at: null, sent_by: null,
  // Taken from the file again when it is issued: the facts it carried may be what is being corrected.
  shipment_details_snapshot: null,
};

/**
 * @param {object} paper
 *   prefix     the entity_ref prefix, `transit_order`
 *   eventKey   "it was unlocked", the same alert as before the client signed
 *   name       how a person says it, "transit order"
 *   moduleKey  its module, for the audit trail
 *   from       the states it can be corrected in
 *   refused    { STATE: sentence } for the others, in full so each has its French
 *   again      its own columns that the next version earns again
 *   signed     (client, row) => has the client signed it though its state does not
 *              say so yet: one of two of them has, and the other is still asked?
 *   signedOn   (row) => was it signed by hand, on a scan the signatures do not know?
 *   lock, update, read   as in paper-approval
 *   fileOpen   (client, dossierId) => throws once its file is closed
 */
function paperCorrection({ prefix, name, moduleKey, eventKey, from, refused, again = {}, signed = async () => false, signedOn = () => false, lock, update, read, fileOpen }) {
  const ref = (id) => `${prefix}:${id}`;

  return async function correct(client, { id, reason, actor = {} }) {
    await atomically(client, async () => {
      const before = await lock(client, id);
      if (!before) throw new AppError("NOT_FOUND", `${name.charAt(0).toUpperCase() + name.slice(1)} not found`, 404);
      // A signature that reached a draft all the same: it cannot be edited, so it must be possible to correct.
      const signedDraft = before.status === "DRAFT" && (await signedPaper().isSigned(client, ref(id)));
      if (!from.includes(before.status) && !signedDraft && !(await signed(client, before))) {
        throw new AppError("BAD_STATE", refused[before.status] || "This paper cannot be corrected now.", 422, { status: before.status });
      }
      const why = String(reason || "").trim();
      if (!why) throw new AppError("VALIDATION_ERROR", "Say what is being corrected.", 422, { reason: ["required"] });
      await fileOpen(client, before.dossier_id);

      const { version } = await signedPaper().end(client, { entityRef: ref(id), reason: why, actor, scan: signedOn(before) || null });
      const after = await update(client, id, { ...AGAIN, ...again });
      await audit(client, {
        actorUserId: actor.user_id || null, action: `${prefix}.corrected`, moduleKey, entityRef: ref(id),
        before, after: { ...after, version, reason: why },
      });
      const unlocked = { entityRef: ref(id), actorUserId: actor.user_id || null };
      await emitEvent(client, { ...unlocked, eventTypeKey: eventKey, moduleKey, payload: { reason: why } });
      // Whoever approved it, asked for it, sent it or has its file: the signed paper is not the one to work from (TRO-20).
      await require("../../../services/workflow/notify-approvals").onReopened(client, { ...unlocked, eventKey, reason: why, sentBy: before.sent_by });
    });
    return read(client, id);
  };
}

module.exports = { paperCorrection };
