"use strict";
/**
 * Compliance flag request validation. The shapes live in `packages/shared`
 * (`compliance`), imported by the client's dialogs as well, so Waive, Request,
 * Approve and Send back refuse exactly what the API refuses. This file keeps
 * the Express middleware only.
 */
const { AppError } = require("../../../utils/errors");
const { compliance: schemas } = require("@praxis/shared");

const mw = (k) => (req, _res, next) => {
  const p = schemas[k].safeParse(req.body || {});
  if (!p.success) return next(new AppError("VALIDATION_ERROR", "Invalid body", 422, p.error.flatten().fieldErrors));
  req.body = p.data;
  return next();
};

const emailPaper = (req, _res, next) =>
  next(schemas.emailPaperParams.safeParse(req.params).success ? undefined : new AppError("NOT_FOUND", "That file was not found", 404));

module.exports = {
  run: mw("run"),
  waive: mw("waive"),
  documentRequest: mw("documentRequest"),
  chase: mw("chase"),
  approveReceived: mw("approveReceived"),
  sendBack: mw("sendBack"),
  matchEmailPaper: mw("matchEmailPaper"),
  emailPaper,
  schemas,
};
