/**
 * WHEN AN APPROVER SENT A COSTING BACK and nobody has submitted it since: one
 * definition, read by the costing list, the queue of requests and the request
 * Sales follow. Null for a costing that never came back, and null again once it
 * is submitted.
 *
 * A rejection returns the costing to Draft, so its status alone does not say it
 * came back: the last decision taken on it does. REJECTED is a costing refused
 * before a rejection returned it to Draft; it can be corrected like the others,
 * unless its file or its request has another costing since.
 */
"use strict";

const { UNLOCK_DECISION } = require("./costing.events");

/**
 * An approval asked for a next version of the costing that was then refused
 * (15872). The approved sheet went on as it was, so nobody sent it back. The
 * costing itself as it was refused is kept beside them (16643) and is none.
 * `t` is the approval_task, `costingId` the costing it was asked on.
 */
const ofRejectedVersionSql = (t, costingId) => `EXISTS (
  SELECT 1 FROM costing_version rv
   WHERE rv.costing_id = ${costingId} AND rv.status = 'REJECTED' AND NOT rv.sent_back
     AND ${t}.created_at BETWEEN rv.requested_at AND rv.decided_at)`;

/** In its author's hands: it can be corrected. `c` is the caller's alias for the costing row, here and below. */
const correctable = (c) => `(${c}.status = 'DRAFT' OR (${c}.status = 'REJECTED' AND NOT EXISTS (
    SELECT 1 FROM costing sb_other
     WHERE sb_other.costing_id <> ${c}.costing_id AND sb_other.status <> 'REJECTED'
       AND (sb_other.dossier_id = ${c}.dossier_id OR sb_other.quote_request_id = ${c}.quote_request_id))))`;

/** `what` of the last decision taken on it, when that decision sent it back. */
const ofLastReturn = (c, what) => `(
    SELECT CASE WHEN sb_task.status = 'REJECTED' THEN ${what} END
      FROM approval_task sb_task
     WHERE sb_task.entity_ref = 'costing:' || ${c}.costing_id
       AND sb_task.status IN ('APPROVED', 'VALIDATED', 'REJECTED')
       AND sb_task.decision_label IS DISTINCT FROM '${UNLOCK_DECISION}'
       AND NOT ${ofRejectedVersionSql("sb_task", `${c}.costing_id`)}
     ORDER BY sb_task.acted_at DESC NULLS LAST, sb_task.created_at DESC
     LIMIT 1)`;

const sentBackAtSql = (c) => `(CASE WHEN ${correctable(c)}
  THEN COALESCE(${ofLastReturn(c, "sb_task.acted_at")}, CASE WHEN ${c}.status = 'REJECTED' THEN ${c}.updated_at END)
  END)`;

/** That same decision's words and person, `{reason, by}` (E2E-112). Null with the day above, and for a costing
 *  refused before its decisions were kept. */
const sentBackWhySql = (c) => `(CASE WHEN ${correctable(c)}
  THEN ${ofLastReturn(c, "jsonb_build_object('reason', sb_task.note, 'by', sb_task.acted_by)")}
  END)`;

module.exports = { sentBackAtSql, sentBackWhySql, ofRejectedVersionSql };
