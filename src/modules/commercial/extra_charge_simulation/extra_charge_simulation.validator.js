"use strict";
const { z } = require("zod");
const { extraCharge } = require("@praxis/shared");
const { AppError } = require("../../../utils/errors");

/** The rules are the shared schema's: the windows refuse the same. */
const schemas = {
  compute: extraCharge.compute,
  tryOnFile: extraCharge.tryOnFile,
  saveLine: extraCharge.saveLine,
  savePort: extraCharge.savePort,
  dossierParam: z.object({ dossierId: z.string().guid() }),
  idParam: z.object({ id: z.string().guid() }),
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
  saveLine: mw("saveLine"),
  savePort: mw("savePort"),
  dossierParam: mw("dossierParam", "params"),
  idParam: mw("idParam", "params"),
  schemas,
};
