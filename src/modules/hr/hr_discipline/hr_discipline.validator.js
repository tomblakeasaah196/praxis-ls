"use strict";
/**
 * The one thing written under /hr/discipline: who is never asked about lateness.
 * The shape is @praxis/shared hrDiscipline, the one the employee page parses with.
 */
const { z } = require("zod");
const { hrDiscipline } = require("@praxis/shared");
const { AppError } = require("../../../utils/errors");

const exemption = hrDiscipline.latenessExemption;
const person = z.object({ employeeId: z.string().guid() });
// AI-facing: the record id travels IN the payload; the copilot has no route param.
const aiExemption = z.object({ employee_id: z.string().guid() }).and(exemption);
const schemas = { exemption, person, aiExemption };

const mw = (k, from = "body") => (req, _res, next) => {
  const p = schemas[k].safeParse(req[from] || {});
  if (!p.success) return next(new AppError("VALIDATION_ERROR", from === "body" ? "Invalid body" : "Invalid employee", 422, p.error.flatten().fieldErrors));
  if (from === "body") req.body = p.data;
  return next();
};

module.exports = { exemption: mw("exemption"), person: mw("person", "params"), schemas };
