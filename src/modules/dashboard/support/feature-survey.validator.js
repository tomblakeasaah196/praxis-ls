/**
 * Feature Feedback, the tenant's request shapes (platform migration 0149). The
 * bodies are `@praxis/shared`'s featureSurvey: the answer form on Support &
 * Feedback validates with the same schema and the same `answerProblems`, so it
 * refuses exactly what this API refuses.
 */
"use strict";

const { featureSurvey } = require("@praxis/shared");
const { AppError } = require("../../../utils/errors");

const BODY = {
  response: featureSurvey.response,
  forward: featureSurvey.forward,
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const validate = (key) => (req, _res, next) => {
  const parsed = BODY[key].safeParse(req.body || {});
  if (!parsed.success) {
    return next(new AppError("VALIDATION_ERROR", "Invalid request body", 422, parsed.error.flatten().fieldErrors));
  }
  req.body = parsed.data;
  return next();
};

/** `:id` is a questionnaire's uuid; anything else answers 404 before a query runs. */
const validateId = (req, _res, next) => {
  if (!UUID.test(String(req.params.id || ""))) {
    return next(new AppError("NOT_FOUND", "This questionnaire was not sent to your organisation.", 404));
  }
  return next();
};

module.exports = { validate, validateId, BODY };
