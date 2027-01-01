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
 *
 * The operations file has the same window over the same trail: `fileHistory`.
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
    const [did, ...words] = kind;
    // Online it is the client's own act. One of ours recorded the other kind: the copy they signed by hand.
    const what = did === "CLIENT_SIGNED" && by ? "CLIENT_SIGNED_BY_HAND" : did;
    return [{ what, by, at, note: words.map((word) => facts && facts[word]).find(Boolean) || null }];
  });
}

/** What the trail calls it on the file itself: what the page calls it, and the fact it says with it. */
const FILE_KINDS = {
  "dossier.created": ["FILE_OPENED"],
  "dossier.updated": ["CHANGED"],
  "dossier.shipment_start": ["CLIENT_ANSWERED"],
  "dossier.origin_unknown": ["ORIGIN_UNKNOWN"],
  "dossier.containers_replaced": ["CONTAINERS", "added"],
  "dossier.extra_charges_saved": ["EXTRA_CHARGES"],
  "dossier.delivery_let_through": ["NOTE_LET_THROUGH", "reason"],
  "dossier.report": ["REPORT"],
  "dossier.status.in_progress": ["STARTED"],
  "dossier.status.completed": ["COMPLETED", "closing_reason"],
  "dossier.status.cancelled": ["CANCELLED", "closing_reason"],
};
/** And on its milestones, for whoever may read those. */
const MILESTONE_KINDS = {
  "milestone.advanced": ["MILESTONE_DONE", "evidence_missing_reason"],
  "milestone.reopened": ["MILESTONE_REOPENED", "reopen_reason"],
  "milestone.stage_inserted": ["MILESTONE_ADDED"],
  "milestone.stage_taken_off": ["MILESTONE_OFF", "reason"],
  "milestone.stage_put_back": ["MILESTONE_BACK"],
  "milestone.committed_date_changed": ["COMMITTED_DATE", "reason"],
};

/**
 * The same page for the operations file itself (APP-50): `{ what, by, at, note,
 * stage }`, newest first. `stage` is the milestone it was about, in both
 * languages; `milestones` is whether this reader may see what was done on them.
 */
async function fileHistory(client, { id, milestones = false }) {
  const kinds = { ...FILE_KINDS, ...(milestones ? MILESTONE_KINDS : {}) };
  const people = await identityPrefix(client);
  const { rows } = await client.query(
    `SELECT l.action, l.before_json AS was, l.after_json AS facts, l.created_at AS at,
            COALESCE(l.actor_name_snapshot, u.full_name) AS by
       FROM ledger_seen l
       LEFT JOIN ${people}person_seen u ON u.user_id = l.actor_user_id
      WHERE l.entity_ref = ANY (ARRAY[$1] || ARRAY(
              SELECT 'milestone_instance:' || milestone_instance_id FROM milestone_instance WHERE $4 AND dossier_id = $2))
        AND l.action = ANY ($3)
        -- Started, or its note changed: the step itself is not done by it.
        AND (l.action <> 'milestone.advanced' OR l.after_json ->> 'status' = 'DONE')
      ORDER BY l.created_at DESC, l.ledger_id DESC
      LIMIT ${LIMIT}`,
    [`dossier:${id}`, id, Object.keys(kinds), milestones],
  );
  return rows.map(({ action, was, facts, at, by }) => {
    const [what, word] = kinds[action];
    const stage = [facts, was].find((x) => x && x.label);
    return {
      what, by, at,
      note: (word && facts && facts[word]) || null,
      stage: what.startsWith("MILESTONE") && stage ? { en: stage.label_en || stage.label, fr: stage.label } : null,
    };
  });
}

module.exports = { paperHistory, fileHistory };
