/**
 * What happened to a paper of the file, newest first, for its History window:
 * who did what, when, and the reason where one was given.
 *
 * Read from the audit trail, which is written with every one of these acts and
 * never changed, so nothing is recorded a second time for it. The client saying
 * no is an event and not an act of ours: it is read from the event log. Each
 * line is a `what` the screen has its words for; anything the trail holds that
 * is not in KINDS is somebody else's business (a certificate, a hash) and is
 * left out.
 */
"use strict";

const { deliveryProof } = require("@praxis/shared");
const { identityPrefix } = require("../../../shared/db/identity-schema");

/** What the trail calls it: what the page calls it, and the fact it says with it. */
const KINDS = {
  created: ["CREATED"],
  updated: ["CHANGED"],
  submitted: ["ASKED_APPROVAL"],
  approval_withdrawn: ["WITHDRAWN"],
  approved: ["APPROVED"],
  approval_rejected: ["NOT_APPROVED", "note"],
  // Each paper has a column of its own for its number.
  issued: ["NUMBERED", "ot_number", "doc_number"],
  unlocked: ["UNLOCKED", "reason"],
  // Before the steps of its file were done, by the CEO (delivery note, 16701).
  let_through: ["LET_THROUGH", "reason"],
  corrected: ["NEW_VERSION", "reason"],
  sent: ["SENT", "to"],
  mail_failed: ["NOT_SENT", "to"],
  refused: ["CLIENT_REFUSED", "reason"],
  signed: ["CLIENT_SIGNED", "signed_by_name"],
  delivered: ["CLIENT_SIGNED", "received_by_name"],
  // The copy that came back after the goods did (BIL-10).
  signed_copy_added: ["CLIENT_SIGNED", "received_by_name"],
  lodged: ["DECLARED", "declaration_ref"],
  cancelled: ["CANCELLED", "cancel_reason"],
};
/** Ours, on the document itself: only a person of the company has an account. */
const OUR_SIGNATURE = "document_signature.signed";
const LIMIT = 200;

/** One page of `{ what, by, at, note }`, newest first. `prefix` is the paper's, `transit_order`. */
async function paperHistory(client, { prefix, id }) {
  const people = await identityPrefix(client);
  const { rows } = await client.query(
    `SELECT h.action, h.facts, h.at, COALESCE(h.actor_name, u.full_name) AS by
       FROM (
         SELECT action, after_json AS facts, created_at AS at, actor_user_id, actor_name_snapshot AS actor_name, ledger_id
           FROM ledger_seen
          WHERE entity_ref = $1 AND (split_part(action, '.', 1) = $2 OR (action = $3 AND actor_user_id IS NOT NULL))
         UNION ALL
         SELECT event_type_key::text, payload, created_at, NULL::uuid, NULL::text, 0
           FROM event_seen WHERE entity_ref = $1 AND event_type_key = $4
       ) h
       LEFT JOIN ${people}person_seen u ON u.user_id = h.actor_user_id
      ORDER BY h.at DESC, h.ledger_id DESC
      LIMIT ${LIMIT}`,
    [`${prefix}:${id}`, prefix, OUR_SIGNATURE, `${prefix}.refused`],
  );
  return rows.flatMap(({ action, facts, at, by }) => {
    if (action === OUR_SIGNATURE) return [{ what: "SIGNED_BY_US", by, at, note: null }];
    const kind = deliveryProof.notSigned(deliveryProof.proofOf(facts)) && action.endsWith(".delivered")
      ? ["DELIVERED_NOT_SIGNED", "proof_reason"] : KINDS[action.slice(prefix.length + 1)];
    if (!kind) return [];
    const [what, ...words] = kind;
    return [{ what, by, at, note: words.map((word) => facts && facts[word]).find(Boolean) || null }];
  });
}

module.exports = { paperHistory };
