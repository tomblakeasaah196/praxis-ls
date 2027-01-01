"use strict";
const { makeService } = require("../../../shared/crud/resource");
const { emitEvent, audit } = require("../../../shared/events/emit");
const { AppError } = require("../../../utils/errors");
const { atomically } = require("../../../shared/db/tx");
const recordNumber = require("../../../services/documents/record-number");
const repo = require("./outbound.repo");
const events = require("./outbound.events");

// Outbound pick/pack/dispatch flow. Order lifecycle drives line handling;
// DISPATCHED stamps dispatched_at and numbers the order. Stock decrement on dispatch is handled by the
// inventory module's move journal (kept decoupled here).
const TRANSITIONS = {
  CREATED: ["PICKING", "CANCELLED"],
  PICKING: ["PACKED", "CANCELLED"],
  PACKED: ["DISPATCHED", "CANCELLED"],
  DISPATCHED: [],
  CANCELLED: [],
};

const base = makeService({ repo, moduleKey: events.MODULE, entity: "outbound", events });

/** Nothing is packed, or leaves, with no goods on it: it would take a number for nothing. */
async function assertHasGoods(client, id, status) {
  if (!["PACKED", "DISPATCHED"].includes(status) || (await repo.hasLines(client, id))) return;
  throw new AppError("ORDER_EMPTY", "This order has no goods yet. Add at least one line first.", 422);
}

/**
 * What releasing an order writes: its date, and its number, which it takes then
 * and never before (D1, owner, 31/12/2026). The same whichever way it is
 * released, and the number it has is kept for life.
 */
async function released(client, { data, before = {}, actor = {} }) {
  if (data.status !== "DISPATCHED" || before.status === "DISPATCHED") return data;
  const order = { ...before, ...data };
  const doc_number = before.doc_number || (await recordNumber.take(client, {
    moduleKey: events.MODULE, dossierId: order.dossier_id, clientId: order.client_id, userId: actor.user_id,
  }));
  return { ...data, dispatched_at: new Date(), doc_number };
}

module.exports = {
  ...base,
  create: (client, { data, actor }) =>
    atomically(client, async () => base.create(client, { data: await released(client, { data, actor }), actor })),
  update: (client, { id, patch, actor }) =>
    atomically(client, async () => {
      const before = await repo.lock(client, id);
      if (!before) return null;
      if (patch.status !== before.status) await assertHasGoods(client, id, patch.status);
      return base.update(client, { id, patch: await released(client, { data: patch, before, actor }), actor });
    }),
  /** As its page shows it: every id by its name. */
  read: (client, id) => repo.read(client, id),
  listLines: (client, orderId) => repo.listLines(client, orderId),

  setStatus: (client, { id, status, actor }) => atomically(client, async () => {
    const before = await repo.lock(client, id);
    if (!before) return null;
    const allowed = TRANSITIONS[before.status] || [];
    if (!allowed.includes(status)) {
      throw new AppError("INVALID_TRANSITION", `Cannot move outbound order ${before.status} → ${status}`, 422);
    }
    await assertHasGoods(client, id, status);
    const row = await repo.update(client, id, await released(client, { data: { status }, before, actor }));
    const entityRef = `outbound:${id}`;
    await emitEvent(client, { eventTypeKey: events.STATUS_CHANGED, moduleKey: events.MODULE, entityRef, actorUserId: actor.user_id });
    await audit(client, { actorUserId: actor.user_id, action: events.STATUS_CHANGED, moduleKey: events.MODULE, entityRef, before, after: row });
    return row;
  }),

  async addLine(client, { orderId, data, actor }) {
    const order = await repo.findById(client, orderId);
    if (!order) return null;
    if (!["CREATED", "PICKING"].includes(order.status)) {
      throw new AppError("ORDER_LOCKED", `Cannot add lines to a ${order.status} order`, 422);
    }
    const line = await repo.insertLine(client, { ...data, outbound_order_id: orderId });
    const entityRef = `outbound:${orderId}`;
    await emitEvent(client, { eventTypeKey: events.LINE_ADDED, moduleKey: events.MODULE, entityRef, actorUserId: actor.user_id });
    await audit(client, { actorUserId: actor.user_id, action: events.LINE_ADDED, moduleKey: events.MODULE, entityRef, after: line });
    return line;
  },

  async setLineFlags(client, { orderId, lineId, picked, packed, actor }) {
    const line = await repo.getLine(client, lineId);
    if (!line || line.outbound_order_id !== orderId) return null;
    const patch = {};
    if (picked !== undefined) patch.picked = picked;
    if (packed !== undefined) patch.packed = packed;
    if (Object.keys(patch).length === 0) return line;
    const updated = await repo.updateLine(client, lineId, patch);
    const entityRef = `outbound:${orderId}`;
    await emitEvent(client, { eventTypeKey: events.LINE_UPDATED, moduleKey: events.MODULE, entityRef, actorUserId: actor.user_id });
    await audit(client, { actorUserId: actor.user_id, action: events.LINE_UPDATED, moduleKey: events.MODULE, entityRef, before: line, after: updated });
    return updated;
  },
};
