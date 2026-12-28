"use strict";
/** Request validation of the supporting bills. The rules are the shared ones (packages/shared/schemas/invoice-package.js). */
const { AppError } = require("../../../utils/errors");
const { invoicePackage: schemas } = require("@praxis/shared");

const mw = (k, from = "body") => (req, _res, next) => {
  const p = schemas[k].safeParse(req[from] || {});
  if (!p.success) return next(new AppError("VALIDATION_ERROR", "Invalid body", 422, p.error.flatten().fieldErrors));
  if (from === "body") req.body = p.data;
  return next();
};

module.exports = {
  schemas,
  addBill: mw("addBill"),
  uploadBill: mw("uploadBill"),
  changeBill: mw("changeBill"),
  removeBill: mw("removeBill", "query"),
  giveReason: mw("giveReason"),
  send: mw("send"),
  nothing: mw("nothing"),
};
