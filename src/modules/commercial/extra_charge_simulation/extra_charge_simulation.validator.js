"use strict";
const { extraCharge } = require("@praxis/shared");
const { AppError } = require("../../../utils/errors");

/** The rules are the shared schema's: the windows refuse the same. */
const schemas = {
  compute: extraCharge.compute,
  tryOnFile: extraCharge.tryOnFile,
  saveOnFile: extraCharge.saveOnFile,
  saveOnFileById: extraCharge.saveOnFileById,
  updateCosting: extraCharge.updateCosting,
  updateCostingById: extraCharge.updateCostingById,
  quoteFile: extraCharge.quoteFile,
  quoteFileById: extraCharge.quoteFileById,
  quote: extraCharge.quote,
  saveLine: extraCharge.saveLine,
  savePort: extraCharge.savePort,
  dossierParam: extraCharge.ofFile,
  idParam: extraCharge.ofSimulation,
};

const mw = (k, from = "body") => (req, _res, next) => {
  const p = schemas[k].safeParse(req[from] || {});
  if (!p.success) return next(new AppError("VALIDATION_ERROR", "Check the fields marked in red.", 422, p.error.flatten().fieldErrors));
  req[from] = p.data;
  return next();
};

module.exports = {
  compute: mw("compute"),
  tryOnFile: mw("tryOnFile"),
  saveOnFile: mw("saveOnFile"),
  updateCosting: mw("updateCosting"),
  quoteFile: mw("quoteFile"),
  quote: mw("quote"),
  saveLine: mw("saveLine"),
  savePort: mw("savePort"),
  dossierParam: mw("dossierParam", "params"),
  idParam: mw("idParam", "params"),
  schemas,
};
