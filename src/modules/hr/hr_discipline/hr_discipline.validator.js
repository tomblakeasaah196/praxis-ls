"use strict";
/**
 * The one thing written under /hr/discipline: who is never asked about lateness.
 * The shapes are @praxis/shared hrDiscipline, the ones the employee page parses with.
 */
const { hrDiscipline } = require("@praxis/shared");
const { AppError } = require("../../../utils/errors");

const { latenessExemption: exemption, employeeRef } = hrDiscipline;
// AI-facing: the record id travels IN the payload; the copilot has no route param.
const aiExemption = employeeRef.and(exemption);
const schemas = { exemption, employeeRef, aiExemption };

const refuse = (message, error) => new AppError("VALIDATION_ERROR", message, 422, error.flatten().fieldErrors);

module.exports = {
  schemas,
  exemption: (req, _res, next) => {
    const p = exemption.safeParse(req.body || {});
    if (!p.success) return next(refuse("Invalid body", p.error));
    req.body = p.data;
    return next();
  },
  person: (req, _res, next) => {
    const p = employeeRef.safeParse({ employee_id: req.params.employeeId });
    return p.success ? next() : next(refuse("Invalid employee", p.error));
  },
};
