"use strict";
/**
 * Treasury transfers (MOD-82): the API's adapter onto the shared shapes.
 *
 * Every rule lives in `@praxis/shared` schemas/treasury-transfer.js, which the
 * Transfers screen validates with too. This file only turns a parse failure
 * into the 422 the rest of the API answers with.
 */
const { treasuryTransfer } = require("@praxis/shared");
const { AppError } = require("../../../utils/errors");

const schemas = {
  create: treasuryTransfer.create,
  update: treasuryTransfer.update,
  reject: treasuryTransfer.reject,
  cancel: treasuryTransfer.cancel,
  send: treasuryTransfer.send,
  receive: treasuryTransfer.receive,
  sendAndReceive: treasuryTransfer.sendAndReceive,
  slip: treasuryTransfer.slip,
  listQuery: treasuryTransfer.listQuery,
  aiDraft: treasuryTransfer.aiDraft,
  aiUpdate: treasuryTransfer.aiUpdate,
  aiById: treasuryTransfer.aiById,
};

const mw = (k) => (req, _res, next) => {
  const p = schemas[k].safeParse(req.body || {});
  if (!p.success) return next(new AppError("VALIDATION_ERROR", "Invalid body", 422, p.error.flatten().fieldErrors));
  req.body = p.data;
  return next();
};

/** The list's filter, parsed into `req.validQuery` (Express may make `req.query` read-only). */
const qw = (k) => (req, _res, next) => {
  const p = schemas[k].safeParse(req.query);
  if (!p.success) return next(new AppError("VALIDATION_ERROR", "Invalid query", 422, p.error.flatten().fieldErrors));
  req.validQuery = p.data;
  return next();
};

module.exports = {
  create: mw("create"), update: mw("update"), reject: mw("reject"), cancel: mw("cancel"),
  send: mw("send"), receive: mw("receive"), sendAndReceive: mw("sendAndReceive"), slip: mw("slip"),
  listQuery: qw("listQuery"), schemas,
};
