"use strict";
/**
 * HR query payloads. The shapes are @praxis/shared hrDiscipline, the same ones
 * the Discipline tab and My HR parse with (tracker I-07).
 */
const { z } = require("zod");
const { hrDiscipline } = require("@praxis/shared");
const { AppError } = require("../../../utils/errors");

const create = hrDiscipline.queryCreate;
const update = hrDiscipline.queryUpdate;
const respond = hrDiscipline.queryRespond;
const close = hrDiscipline.queryClose;
const answer = hrDiscipline.queryAnswer;
// AI-facing: the record id travels IN the payload — the copilot has no route param.
const id = { hr_query_id: z.string().guid() };
const aiUpdate = update.extend(id);
const aiClose = close.extend(id);
const aiAnswer = answer.extend(id);
const schemas = { create, update, respond, close, answer, aiUpdate, aiClose, aiAnswer };

const mw = (k) => (req, _res, next) => {
  const p = schemas[k].safeParse(req.body || {});
  if (!p.success) return next(new AppError("VALIDATION_ERROR", "Invalid body", 422, p.error.flatten().fieldErrors));
  req.body = p.data;
  return next();
};

/** GET /hr/queries/deadline: whose working week to read, or nobody's. */
const deadlineQuery = hrDiscipline.employeeRef.partial();
function deadline(req, _res, next) {
  const p = deadlineQuery.safeParse({ employee_id: req.query.employee_id || undefined });
  if (!p.success) return next(new AppError("VALIDATION_ERROR", "Invalid query", 422, p.error.flatten().fieldErrors));
  return next();
}

module.exports = { deadline, create: mw("create"), update: mw("update"), respond: mw("respond"), close: mw("close"), answer: mw("answer"), schemas };
