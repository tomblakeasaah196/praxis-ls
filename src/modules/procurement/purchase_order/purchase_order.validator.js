"use strict";
const { purchaseOrder: shared } = require("@praxis/shared");
const { AppError } = require("../../../utils/errors");
const { signingProofSchema } = require("../../vault/document_signature/signing-proof.schema");

const schemas = {
  create: shared.create,
  update: shared.update,
  // `proof`: who is approving, confirmed. The assistant never holds one, so aiTransition has none.
  transition: shared.transition.extend({ proof: signingProofSchema.optional() }),
  // The unlock loop (10721), gated on `action`, mirroring costing 10718.
  unlock: shared.unlock,
  // AI-facing: purchase_order_id in the payload, from the list_purchase_orders picker.
  aiUpdate: shared.aiUpdate,
  aiTransition: shared.aiTransition,
  aiUnlock: shared.aiUnlock,
};
const mw = (k) => (req, _res, next) => {
  const p = schemas[k].safeParse(req.body);
  if (!p.success) return next(new AppError("VALIDATION_ERROR", "Invalid body", 422, p.error.flatten().fieldErrors));
  req.body = p.data; return next();
};
module.exports = { create: mw("create"), update: mw("update"), transition: mw("transition"), unlock: mw("unlock"), schemas };
