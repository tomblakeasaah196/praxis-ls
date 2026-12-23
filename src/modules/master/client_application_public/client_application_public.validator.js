/**
 * The public Account Opening Form's request shapes: an adapter over
 * `@praxis/shared` clientApplication, plus the timing trap every public form
 * carries (public_intake.validator.js): a submission sent less than 1.5
 * seconds after the form opened is a bot's.
 */
"use strict";
const { clientApplication: shared } = require("@praxis/shared");
const { AppError } = require("../../../utils/errors");
const { body } = require("../../../shared/http/validate");

/** The answers, with the honeypot and the timing trap checked and then dropped. */
function submit(req, _res, next) {
  const p = shared.submit.safeParse(req.body);
  if (!p.success) {
    const fields = {};
    for (const i of p.error.issues) (fields[i.path.join(".") || "_"] ||= []).push(i.message);
    return next(new AppError("VALIDATION_ERROR", "Some answers need another look", 422, fields));
  }
  if (p.data.form_started_at && Date.now() - p.data.form_started_at < 1500) {
    return next(new AppError("SPAM_REJECTED", "Submission rejected", 422));
  }
  req.body = { answers: p.data.answers, form_version: p.data.form_version || null };
  return next();
}

module.exports = {
  submit,
  documentUpload: body(shared.documentUpload),
  signStart: body(shared.signStart),
  signComplete: body(shared.signComplete),
};
