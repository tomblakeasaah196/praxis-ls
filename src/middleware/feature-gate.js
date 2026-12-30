/**
 * Generic EMV/feature gate — blocks a route unless the tenant's projected
 * feature_state has `featureKey` = 'on'. Used to make every module toggleable
 * from the company dashboard. AI routes use the same gate via ai-gate.
 *
 * API-F3: these used to answer with `res.status(...).json(...)` directly, which
 * skipped the error handler and therefore omitted `request_id` — so the one
 * class of failure a caller is most likely to report ("the feature is off",
 * "unknown workspace") was the one class they could not quote a correlation id
 * for. Going through `next(AppError)` gives the uniform envelope, the log line
 * and the 5xx report for free, and cannot drift out of sync the way six
 * hand-written literals can.
 */
"use strict";

const { AppError } = require("../utils/errors");

/**
 * What a person reads when a feature is off (Smart Comms audit C15). The
 * message reaches a screen as it is (a call link opened with calls off showed
 * "Feature 'calls' is off for this tenant"), so it is written for the reader,
 * not the log. The code stays FEATURE_DISABLED for anything that branches on it.
 */
const OFF_MESSAGES = Object.freeze({
  calls: "Calls are switched off for your company.",
  call_recording: "Call recording is switched off for your company.",
  group_calls: "Group calls are switched off for your company.",
});

function offMessage(featureKey) {
  return OFF_MESSAGES[featureKey] || "This is switched off for your company.";
}

function requireFeature(featureKey) {
  return async function gate(req, _res, next) {
    if (!req.tenantDb) {
      return next(new AppError("NO_TENANT_CONTEXT", "tenantContext must run first", 500));
    }
    try {
      const on = await req.tenantDb(async (c) => {
        const { rows } = await c.query(
          "SELECT state FROM feature_state WHERE feature_key=$1",
          [featureKey],
        );
        return rows[0] && rows[0].state === "on";
      });
      if (!on) {
        // The key travels in `details`, which is where a caller or a test
        // tells one gate from another; the message is for the person.
        return next(new AppError("FEATURE_DISABLED", offMessage(featureKey), 403, { feature: featureKey }));
      }
      return next();
    } catch (err) {
      return next(err);
    }
  };
}

module.exports = { requireFeature, offMessage };
