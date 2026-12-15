"use strict";
/**
 * ONE CLOCK (owner's decision, 15 Dec 2026): "There is no test clock-in or live
 * clock-in. Same results everywhere, whether on live or test. Test may be read
 * only. Changes can be made only on live."
 *
 * The clock has written to LIVE since 16 Oct 2026 (attendance.controller
 * `clockDb`), but every other attendance handler followed `X-Praxis-Env`. So in
 * TEST the screens read a sandbox nobody can clock into any more: the top bar
 * showed a shift running while Today said "No clock-ins", Not In Yet listed the
 * person who was clocked in, and History and the Map were empty.
 *
 * Attendance is a record of where real people were, not something to try out
 * on a copy. So every attendance route reads LIVE, whatever the header says,
 * and in TEST the router is read-only: a manager change (Reopen, a review
 * decision, Run a Day Again, the charges switch, worksites, devices) is refused
 * out loud with words a person can act on. The clock itself stays the one
 * exception that writes in both modes, because it is the same clock in both:
 * a person clocks in once, and that punch is the one payroll pays on.
 *
 * Same model as chat (smartcomm.env `COMMS_LIVE_ONLY`): real in both modes.
 */
const { AppError } = require("../../../utils/errors");

/** The caller's own clock. Writes LIVE in both modes; never refused. */
const CLOCK_WRITES = [
  /^\/clock-in\/?$/,
  /^\/clock-out\/?$/,
  /^\/fix\/?$/,
  /^\/undo-clock-out\/?$/,
  /^\/reminder\/snooze\/?$/,
  /^\/devices\/[^/]+\/name\/?$/,
];

const READS = new Set(["GET", "HEAD", "OPTIONS"]);

function isClockWrite(path) {
  return CLOCK_WRITES.some((re) => re.test(path));
}

/**
 * Router middleware. Runs after auth, so `req.env` and `req.tenantDbIn` exist.
 * `req.tenantDb` is pinned to LIVE for the rest of the request, so every
 * handler in the module reads and writes the one set of punches without each
 * of them having to remember to.
 */
function oneClock(req, _res, next) {
  if (typeof req.tenantDbIn === "function") {
    req.tenantDb = (fn) => req.tenantDbIn("live", fn);
  }
  if (req.env === "sandbox" && !READS.has(req.method) && !isClockWrite(req.path)) {
    return next(new AppError(
      "ATTENDANCE_LIVE_ONLY",
      "Attendance is the same in Live and Test, and Test is read-only. Switch to Live to make this change.",
      409,
    ));
  }
  return next();
}

module.exports = { oneClock, isClockWrite, CLOCK_WRITES };
