"use strict";
/**
 * HR sanction payloads. The shapes are @praxis/shared hrDiscipline, the same
 * ones the Discipline tab's Sanction dialog parses with (tracker I-07).
 */
const { hrDiscipline } = require("@praxis/shared");
const { AppError } = require("../../../utils/errors");

const create = hrDiscipline.sanctionCreate;
const update = hrDiscipline.sanctionUpdate;
const decide = hrDiscipline.sanctionDecide;
const issue = hrDiscipline.sanctionIssue;
const drop = hrDiscipline.sanctionDrop;
// AI-facing: the record id travels IN the payload — the copilot has no route param.
const aiUpdate = hrDiscipline.sanctionRef.and(update);
const aiLift = hrDiscipline.sanctionRef;
const aiDecide = hrDiscipline.sanctionRef.and(decide);
const aiIssue = hrDiscipline.sanctionRef.and(issue);
const aiDrop = hrDiscipline.sanctionRef.and(drop);
const schemas = { create, update, decide, issue, drop, aiUpdate, aiLift, aiDecide, aiIssue, aiDrop };

const mw = (k) => (req, _res, next) => {
  const p = schemas[k].safeParse(req.body || {});
  if (!p.success) return next(new AppError("VALIDATION_ERROR", "Invalid body", 422, p.error.flatten().fieldErrors));
  req.body = p.data;
  return next();
};

module.exports = { create: mw("create"), update: mw("update"), decide: mw("decide"), issue: mw("issue"), drop: mw("drop"), schemas };
