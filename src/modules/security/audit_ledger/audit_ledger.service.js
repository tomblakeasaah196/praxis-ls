/**
 * Read-only ledger CRUD (generic) plus restore-from-soft-delete — the
 * "Two-tier deletion model" gap in WORK_TO_BE_DONE.md: "soft_delete rows
 * can be written but nothing reads them back to actually restore a
 * record." Maker-checker two-step, matching the DB's own CHECK
 * (restored_by <> deleted_by) and the RBAC journey doc's "Second Admin
 * co-approves restores": requestRestore() flags intent, restore() is the
 * second, different admin actually confirming it.
 *
 * Deliberately NOT a purge: permanent deletion is irreversible by design and
 * is done by Praxis from the platform console (src/services/platform/purge/,
 * on the CEO's written yes); this is the everyday, reversible path
 * ("Super Admin: soft-delete; restore", just the MOD-69 grant).
 */
"use strict";
const { makeService } = require("../../../shared/crud/resource");
const { emitEvent, audit } = require("../../../shared/events/emit");
const { AppError } = require("../../../utils/errors");
const entityRegistry = require("../../../shared/crud/entity-registry");
const repo = require("./audit_ledger.repo");
const events = require("./audit_ledger.events");
const decisions = require("../../../services/workflow/decisions");
/** Where restores are decided: the Audit Ledger, with its soft deletes. */
const AUDIT_URL = "/governance/audit";

const crud = makeService({ repo, moduleKey: events.MODULE, entity: "audit_ledger", events });

const listSoftDeletes = (client, q) => repo.listSoftDeletes(client, q);

async function requestRestore(client, { id, actor }) {
  const row = await repo.requestRestore(client, id, actor.user_id);
  if (!row) {
    throw new AppError("NOT_FOUND", "Soft-delete record not found or already restored", 404);
  }
  await emitEvent(client, {
    eventTypeKey: events.RESTORE_REQUESTED,
    moduleKey: events.MODULE,
    entityRef: row.entity_ref,
    actorUserId: actor.user_id,
  });
  // A restore waits on a second admin: on the Approvals list and in Awaiting
  // Me, and the approvers told (the person who deleted it never decides it).
  await decisions.open(client, {
    entityRef: `soft_delete:${id}`, moduleKey: events.MODULE, label: "Restore request",
    requestedBy: actor.user_id || null, url: AUDIT_URL,
  });
  return row;
}

async function restore(client, { id, actor }) {
  const row = await repo.getSoftDelete(client, id);
  if (!row) throw new AppError("NOT_FOUND", "Soft-delete record not found", 404);
  if (row.restored_at) throw new AppError("ALREADY_RESTORED", "Already restored", 409);

  // Maker-checker — checked here first for a clean 403 (the DB's own CHECK
  // constraint would also reject this, but as a raw 500).
  if (row.deleted_by && row.deleted_by === actor.user_id) {
    throw new AppError(
      "FORBIDDEN",
      "The person who deleted a record cannot restore it themselves. A second admin must do it",
      403,
    );
  }

  const [entity, pkValue] = String(row.entity_ref || "").split(":");
  const meta = entityRegistry.getEntityMeta(entity);
  if (!meta) {
    throw new AppError(
      "RESTORE_NOT_SUPPORTED",
      `No known table for entity "${entity}": can't restore automatically`,
      422,
    );
  }

  const exists = await repo.rowExists(client, meta.table, meta.pk, pkValue);
  if (!exists) {
    await repo.reinsertFromPayload(client, meta.table, row.payload_json);
  } else if (meta.activeColumn) {
    await repo.reactivate(client, meta.table, meta.pk, meta.activeColumn, pkValue);
  }
  // else: the table has no activeColumn, so "delete" never actually hid
  // the row — soft_delete was the only record a delete happened. Marking
  // it restored below is the whole fix in that case.

  const restored = await repo.markRestored(client, id, actor.user_id);
  await decisions.settle(client, `soft_delete:${id}`, { approved: true, actor });
  await emitEvent(client, {
    eventTypeKey: events.RESTORED,
    moduleKey: events.MODULE,
    entityRef: row.entity_ref,
    actorUserId: actor.user_id,
  });
  await audit(client, {
    actorUserId: actor.user_id,
    action: events.RESTORED,
    moduleKey: events.MODULE,
    entityRef: row.entity_ref,
    after: row.payload_json,
  });
  return restored;
}

// ── Access reviews (4.1) ──
const REVIEW_DECISIONS = ["approved", "revoked", "flagged"];

async function createReview(client, { name, actor }) {
  const review = await repo.createReview(client, { name, createdBy: actor.user_id });
  await repo.snapshotEntries(client, review.review_id);
  await audit(client, { actorUserId: actor.user_id, action: "access_review.created", moduleKey: events.MODULE, entityRef: "access_review:" + review.review_id, after: review });
  return review;
}
const listReviews = (client, q) => repo.listReviews(client, q);
async function getReview(client, id) {
  const review = await repo.getReview(client, id);
  if (!review) throw new AppError("NOT_FOUND", "Access review not found", 404);
  const entries = await repo.listEntries(client, id);
  return { ...review, entries };
}
async function decideEntry(client, { reviewId, entryId, decision, note, actor }) {
  if (!REVIEW_DECISIONS.includes(decision)) {
    throw new AppError("BAD_DECISION", `The decision must be one of ${REVIEW_DECISIONS.join(", ")}`, 422);
  }
  const row = await repo.decideEntry(client, { reviewId, entryId, decision, note, decidedBy: actor.user_id });
  if (!row) throw new AppError("NOT_FOUND", "Review entry not found", 404);
  await audit(client, { actorUserId: actor.user_id, action: "access_review.entry.decided", moduleKey: events.MODULE, entityRef: "access_review_entry:" + entryId, after: row });
  return row;
}
async function completeReview(client, { id, actor }) {
  const row = await repo.completeReview(client, { id, completedBy: actor.user_id });
  if (!row) throw new AppError("NOT_FOUND", "Access review not found or already completed", 404);
  await audit(client, { actorUserId: actor.user_id, action: "access_review.completed", moduleKey: events.MODULE, entityRef: "access_review:" + id, after: row });
  return row;
}

// ── Security-events read (4.2) ──
const listSecurityEvents = (client, q) => repo.listSecurityEvents(client, q);

// The Control Tower's self-scoped feed. Thin pass-through — the controller
// runs it against BOTH the identity client and the tenant client and merges
// the two ordered lists.
const myFeed = (client, userId, cap) => repo.myFeed(client, userId, cap);
const searchLog = (client, opts) => repo.searchLog(client, opts);

module.exports = {
  ...crud, listSoftDeletes, requestRestore, restore,
  createReview, listReviews, getReview, decideEntry, completeReview,
  listSecurityEvents,
  myFeed,
  searchLog,
};
