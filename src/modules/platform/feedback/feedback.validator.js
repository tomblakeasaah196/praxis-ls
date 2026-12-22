/**
 * Feature Feedback request shapes (platform migration 0149). The bodies are
 * `@praxis/shared`'s featureSurvey, the one definition the tenant's answer form
 * and API also read; this file only adapts them to Express and checks the path.
 */
"use strict";

const { featureSurvey } = require("@praxis/shared");
const { AppError } = require("../../../utils/errors");

const BODY = {
  draft: featureSurvey.draftRequest,
  create: featureSurvey.survey,
  patch: featureSurvey.surveyPatch,
  send: featureSurvey.send,
  language: featureSurvey.recipientLanguage,
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG = /^[a-z0-9][a-z0-9_-]{1,62}$/;

const validate = (key) => (req, _res, next) => {
  const parsed = BODY[key].safeParse(req.body || {});
  if (!parsed.success) {
    return next(new AppError("VALIDATION_ERROR", "Invalid request body", 422, parsed.error.flatten().fieldErrors));
  }
  req.body = parsed.data;
  return next();
};

/** `:id` is a questionnaire's uuid and `:slug` an organisation's; anything else is a typo or a probe. */
const validateParams = (req, _res, next) => {
  if (req.params.id !== undefined && !UUID.test(req.params.id)) {
    return next(new AppError("VALIDATION_ERROR", "Invalid path parameters", 422, { id: ["not a questionnaire"] }));
  }
  if (req.params.slug !== undefined && !SLUG.test(req.params.slug)) {
    return next(new AppError("VALIDATION_ERROR", "Invalid path parameters", 422, { slug: ["not an organisation"] }));
  }
  return next();
};

module.exports = { validate, validateParams, BODY };
