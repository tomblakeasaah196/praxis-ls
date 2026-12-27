"use strict";

const statusChange = (status) => "costing." + String(status).toLowerCase();
/** Unlock actions get their own event keys so a workflow chain can bind to the
 *  GRANT (costing.unlocked) without also firing on the request. */
const UNLOCK_EVENT = {
  REQUEST_UNLOCK: "costing.unlock_requested",
  UNLOCK: "costing.unlocked",
  DENY_UNLOCK: "costing.unlock_denied",
};
const unlockEvent = (action) => UNLOCK_EVENT[action] || statusChange(action);
/** The decision a request to reopen an approved costing waits on. Refusing it
 *  leaves the costing approved, so it is never read as the costing sent back. */
const UNLOCK_DECISION = "Costing unlock request";
// 12774 — a reminder sent to whoever is holding a pending sheet. Its own key
// rather than a status change, because nothing about the costing moved: this
// records that somebody was asked to look at it.
// 15872: the next version of an approved costing. Said in the audit trail; the
// people concerned are told by its approval, like any other.
const VERSION_PROPOSED = "costing.version_proposed";
const VERSION_APPROVED = "costing.version_approved";
const VERSION_REJECTED = "costing.version_rejected";
module.exports = {
  VERSION_PROPOSED, VERSION_APPROVED, VERSION_REJECTED, MODULE: "MOD-46", CREATED: "costing.created", UPDATED: "costing.updated", APPROVED: "costing.approved", NUDGED: "costing.nudged", statusChange, UNLOCK_EVENT, unlockEvent, UNLOCK_DECISION };
