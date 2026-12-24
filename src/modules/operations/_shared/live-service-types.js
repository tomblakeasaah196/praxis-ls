"use strict";
/**
 * SERVICE TYPES ARE CHANGED ON LIVE ONLY (OPS-01, owner's decision 23/12/2026).
 *
 * An operations file asked for other fields in TEST than in LIVE. TEST now takes
 * every service type from LIVE as it changes (migration 15753): its names,
 * reference letters, container setting, file form and milestone chain. A change
 * made in TEST would be undone by the next change on LIVE, so it is refused out
 * loud instead, in words a person can act on. Same model as attendance
 * (hr/attendance/attendance.env.js).
 *
 * Asked of the CONNECTION, in the service: the assistant and a script reach the
 * same services with no request and no route in between.
 *
 * TEST keeps what is its own: the costing lines scoped to a service and their
 * level, the service's website page, and the milestones of a file.
 */
const { AppError } = require("../../../utils/errors");

async function assertServiceTypesOnLive(client) {
  const { rows } = await client.query("SELECT current_schema() AS schema");
  if (rows[0] && rows[0].schema === "sandbox") {
    throw new AppError(
      "SERVICE_TYPES_LIVE_ONLY",
      "Service types are the same in Live and Test, and are changed in Live. Switch to Live to make this change.",
      409,
    );
  }
}

module.exports = { assertServiceTypesOnLive };
