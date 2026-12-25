/** Supplier / partner master (MOD-04) — incl. mobile money + non-resident (SIT
 *  withholding, KB §17). Numbered ref; SQL in repo.
 *
 *  Like the client master, create enforces the tenant field-requirement policy
 *  (§5.2) and update allocates the auxiliary COA account on activation (§3). */
"use strict";
const repo = require("./supplier_master.repo");
const events = require("./supplier_master.events");
const masterConfig = require("../master_config/master_config.service");
const partyWrite = require("../_shared/party-write.service");
const changeRequest = require("../_shared/change-request.service");
const { emitEvent, audit } = require("../../../shared/events/emit");
const { AppError } = require("../../../utils/errors");
const { atomically } = require("../../../shared/db/tx");
const discardRepo = require("./supplier_master.discard.repo");

/**
 * Review #29 — `payment_methods` (the list) is canonical; `payment_method`
 * (the scalar) is the legacy mirror every existing reader still consumes
 * (WHT reports, mail binding context, the 360). One writer keeps them in
 * step in BOTH directions, so an old caller sending only the scalar and a
 * new form sending only the list both leave a consistent row.
 */
function syncPaymentMethods(patch) {
  if (Array.isArray(patch.payment_methods)) {
    patch.payment_method = patch.payment_methods[0] || null;
  } else if (patch.payment_method !== undefined && patch.payment_methods === undefined) {
    patch.payment_methods = patch.payment_method ? [patch.payment_method] : null;
  }
  return patch;
}

async function create(client, { data, actor = {} }) {
  const { registrations, primary_contact, primary_address, ...masterData } = data;
  syncPaymentMethods(masterData);
  return atomically(client, async () => {
    partyWrite.validateRegistrations({ registrations, country: masterData.country_code, kind: "supplier", category: null });
    Object.assign(masterData, partyWrite.niuRccmMirror(registrations), { name_norm: partyWrite.normalizeName(masterData) });
    await masterConfig.enforceRequired(client, "SUPPLIER", { ...masterData, registrations, primary_contact, primary_address });
    const payload = { registration_status: "DRAFT", ...masterData };
    // Every new supplier gets a reference, with or without a corporate entity
    // (F-12): the header shows it and Merge asks for it.
    const ref = payload.ref || (await partyWrite.allocateRef(client, { moduleKey: events.MODULE, entityId: payload.entity_id || null }));
    const row = await repo.insert(client, { ...payload, ref });
    await partyWrite.writeChildren(client, { kind: "supplier", partyId: row.supplier_id, registrations, primary_contact, primary_address });
    await emitEvent(client, { eventTypeKey: events.CREATED, moduleKey: events.MODULE, entityRef: "supplier:" + row.supplier_id, actorUserId: actor.user_id || null });
    await audit(client, { actorUserId: actor.user_id || null, action: events.CREATED, moduleKey: events.MODULE, entityRef: "supplier:" + row.supplier_id, after: row });
    return row;
  });
}

async function update(client, { id, patch, actor = {}, env }) {
  const before = await repo.get(client, id);
  if (!before) throw new AppError("NOT_FOUND", "Supplier not found", 404);
  const masterPatch = { ...patch };
  syncPaymentMethods(masterPatch);
  const { registrations } = masterPatch;
  delete masterPatch.registrations; delete masterPatch.primary_contact; delete masterPatch.primary_address;
  if (registrations) {
    partyWrite.validateRegistrations({ registrations, country: masterPatch.country_code ?? before.country_code, kind: "supplier", category: null });
  }
  return atomically(client, async () => {
    // See the client master: only what changed, one request per change for
    // the Suppliers chain in LIVE (D1, F-04), applied at once in TEST.
    const changes = await changeRequest.governMasterEdit(client, { kind: "supplier", partyId: id, before, patch: masterPatch, registrations });
    const row = Object.keys(masterPatch).length ? await repo.update(client, id, masterPatch) : before;
    const pending = await changeRequest.settleMasterEdit(client, { kind: "supplier", partyId: id, changes, env: await changeRequest.envOf(client, env), actor });
    await emitEvent(client, { eventTypeKey: events.UPDATED, moduleKey: events.MODULE, entityRef: "supplier:" + id, actorUserId: actor.user_id || null });
    await audit(client, { actorUserId: actor.user_id || null, action: events.UPDATED, moduleKey: events.MODULE, entityRef: "supplier:" + id, before, after: row });
    const result = await repo.get(client, id);
    if (pending.length) {
      result.pending_change = pending[0];
      result.pending_changes = pending;
    }
    return result;
  });
}

/**
 * What a discard would refuse on, asked before the destructive button is
 * offered (A-06): a supplier with history is told "Deactivate instead"
 * without first being asked to confirm a delete. Same shape as the client's.
 */
async function discardCheck(client, { id }) {
  const row = await repo.get(client, id);
  if (!row) throw new AppError("NOT_FOUND", "Supplier not found", 404);
  const counts = await discardRepo.history(client, id);
  const history = Object.entries(counts)
    .filter(([, n]) => Number(n) > 0)
    .map(([key, n]) => ({ key, count: Number(n), label: discardRepo.HISTORY_LABELS[key] || key }));
  const isDraft = row.registration_status === "DRAFT";
  return {
    supplier_id: id,
    registration_status: row.registration_status,
    can_discard: isDraft && history.length === 0,
    reason: !isDraft ? "NOT_DRAFT" : history.length ? "HAS_HISTORY" : null,
    history,
  };
}

/**
 * Discard a DRAFT supplier with no history (A-06): one transaction, the row
 * locked, history re-counted under the lock, its own rows snapshotted into
 * the audit trail, then removed. Not in the AI manifest: the assistant may
 * not delete a supplier.
 */
async function discard(client, { id, actor = {} }) {
  return atomically(client, async () => {
    const { rows } = await client.query("SELECT * FROM supplier_master WHERE supplier_id = $1 FOR UPDATE", [id]);
    const row = rows[0];
    if (!row) throw new AppError("NOT_FOUND", "Supplier not found", 404);
    if (row.registration_status !== "DRAFT") {
      throw new AppError("SUPPLIER_NOT_DRAFT", "Only a draft supplier can be discarded. Deactivate instead.", 409, { registration_status: row.registration_status });
    }
    const check = await discardCheck(client, { id });
    if (check.history.length) {
      throw new AppError(
        "SUPPLIER_HAS_HISTORY",
        `This supplier already has ${check.history.map((h) => `${h.label} (${h.count})`).join(", ")}. Deactivate instead.`,
        409,
        { history: check.history },
      );
    }
    const children = await discardRepo.children(client, id);
    const snapshot = { supplier: row, ...children };
    const removed = await discardRepo.removeAll(client, id);
    if (removed !== 1) throw new AppError("SUPPLIER_NOT_DRAFT", "Only a draft supplier can be discarded. Deactivate instead.", 409);
    await emitEvent(client, { eventTypeKey: events.DISCARDED, moduleKey: events.MODULE, entityRef: "supplier:" + id, actorUserId: actor.user_id || null });
    await audit(client, { actorUserId: actor.user_id || null, action: events.DISCARDED, moduleKey: events.MODULE, entityRef: "supplier:" + id, before: snapshot, after: null, isSensitive: true });
    return {
      discarded: true,
      supplier_id: id,
      removed: Object.fromEntries(Object.entries(children).map(([k, v]) => [k, v.length])),
    };
  });
}

const get = (client, id) => repo.get(client, id);
const list = (client, q) => repo.list(client, q);
const listPaged = (client, q) => repo.listPaged(client, q);
module.exports = { create, update, get, list, listPaged, discardCheck, discard };
