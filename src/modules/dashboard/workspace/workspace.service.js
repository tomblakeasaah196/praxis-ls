"use strict";
const repo = require("./workspace.repo");
const { forCaller, withFacts } = require("../../workflow/approval-facts");
const reconService = require("../../costing/dossier_reconciliation/dossier_reconciliation.service");

/**
 * My Workspace.
 *
 * The focused reads are intentionally separate. Today can show an unavailable
 * approvals panel while unread alerts continue to work, instead of converting
 * one failed query into a convincing empty dashboard.
 */
async function approvals(client, user, viewer = null) {
  const v = viewer || {
    userId: user && user.user_id ? user.user_id : null,
    roleIds: user && user.role_ids ? user.role_ids : [],
    moduleKeys: [],
    isCeo: !!(user && user.is_ceo),
  };
  const rows = await repo.approvals(client, v);
  // Name the record by its own number. Only on a row whose module the caller
  // holds `approve` on (the query already narrowed to those, or the CEO): a
  // module-less row is open to anyone, so it keeps the humanised ref.
  const named = rows.filter((r) => v.isCeo || r.module_key);
  const labels = named.length ? await repo.refNumbers(client, named.map((r) => r.entity_ref)) : {};
  // ...and a money record by whose it is, how much and of what day (INV-05).
  // The reader's own request is said to be theirs, as in the queue: the Review
  // window does not open it as the next one to answer (D10).
  const reader = { user_id: v.userId, is_ceo: v.isCeo };
  return withFacts(client, rows.map((r) => ({
    ...forCaller(r, reader),
    entity_label: (v.isCeo || r.module_key) && labels[r.entity_ref] ? labels[r.entity_ref] : null,
  })), v);
}

async function alerts(client, user) {
  return user && user.user_id ? repo.unread(client, user.user_id) : [];
}

async function mine(client, user, viewer = null) {
  // Cash to account for is a separate product queue and remains best-effort: a
  // missing costing module must not prevent the Workspace facade from serving
  // approvals and alerts.
  const owed = user && user.user_id
    ? await reconService.receiptsOwed(client, { userId: user.user_id }).catch(() => ({ count: 0, total_ttc: 0, items: [] }))
    : { count: 0, total_ttc: 0, items: [] };
  return {
    approvals_awaiting_me: await approvals(client, user, viewer),
    unread_notifications: await alerts(client, user),
    receipts_owed: owed,
  };
}

module.exports = { mine, approvals, alerts };
