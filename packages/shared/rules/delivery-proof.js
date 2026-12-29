"use strict";

/**
 * How we know the client has the goods (BIL-10, owner decision, 29/12/2026).
 *
 * Whoever confirms a delivery says how it was confirmed: the note the client
 * signed, a message from them, or nothing yet. Without the signed copy, they
 * also say why. The note then reads "Delivered, Not Signed" until the copy is
 * added, or the client signs online.
 *
 * One rule, read by the window that asks, by the server that checks, and by a
 * goods receipt that points to the note.
 */
const SIGNED_COPY = "SIGNED_COPY";
const CLIENT_MESSAGE = "CLIENT_MESSAGE";
const NONE = "NONE";
/** How a delivery is confirmed by hand. The code is what is stored. */
const PROOFS = Object.freeze([SIGNED_COPY, CLIENT_MESSAGE, NONE]);

/** What each one is worth to somebody who reads the note later. */
const SIGNED = "SIGNED";
const MESSAGE = "MESSAGE";

const said = (v) => String(v || "").trim();

/**
 * What is missing from a confirmation, field by field: `{}` when nothing is.
 * A copy sent with no word on how is the signed copy.
 */
function missing({ proof, signature_vault_id: copy, message_vault_id: message, reason } = {}) {
  const how = proof || (copy ? SIGNED_COPY : null);
  if (!how) return { proof: "Say how the delivery was confirmed." };
  if (how === SIGNED_COPY) return copy ? {} : { signature_vault_id: "Attach the copy the client signed." };
  return {
    ...(how === CLIENT_MESSAGE && !message ? { message_vault_id: "Attach the client's message." } : {}),
    ...(said(reason) ? {} : { reason: "Say why there is no signed copy." }),
  };
}

/**
 * What stands behind a delivered note: SIGNED (on paper or online), MESSAGE,
 * NONE, or null while it is not delivered. Null too for one confirmed before
 * this was asked, when nobody said how.
 */
function proofOf(note) {
  const n = note || {};
  if (n.status !== "DELIVERED") return null;
  if (n.signature_vault_id || n.signature_request_id) return SIGNED;
  if (n.proof_kind === CLIENT_MESSAGE && n.proof_vault_id) return MESSAGE;
  return n.proof_kind ? NONE : null;
}

/** Delivered, and the client has not signed: what its status says. */
const notSigned = (proof) => proof === MESSAGE || proof === NONE;
/** Whether a goods receipt may point to it: their signature or their message, never our word alone. */
const proves = (proof) => proof === SIGNED || proof === MESSAGE;

module.exports = { SIGNED_COPY, CLIENT_MESSAGE, NONE, PROOFS, SIGNED, MESSAGE, missing, proofOf, notSigned, proves };
