/**
 * Worker job: one call's deadline (calls audit D1; smartcomm.call.clock.js).
 *
 *   "ring"      dial + 60 s: NO_ANSWER if the row still rings;
 *   "cap"       answer + 30 min: ENDED(max_duration) if still in the call;
 *   "liveness"  when the newest media beat would have run out:
 *               ENDED(disconnected) if nobody is on the call any more.
 *   "hold"      five minutes on hold: ENDED(hold_timeout) if it still is;
 *   "view"      a phone's page left the screen and said nothing more: on hold;
 *   "group…"    a group call's own (smartcomm.group-call.clock.js).
 *
 * Each re-reads the row and moves it through the guarded transition, so a
 * job that runs after a real hang-up, or twice, changes nothing.
 */
"use strict";

const registry = require("../../services/tenant/registry.service");
const callService = require("../../modules/smartcomm/smartcomm.call.service");
const groups = require("../../modules/smartcomm/smartcomm.group-call.clock");

const RUN = {
  ...groups.RUN,
  ring: callService.expireRing,
  cap: callService.capCall,
  liveness: callService.checkLiveness,
  hold: callService.expireHold,
  view: callService.checkView,
};

module.exports = async function commsCallClock(job) {
  const { callId, tenantMeta, env = "live", ...more } = job.data || {};
  const run = RUN[job.name];
  if (!run) throw new Error(`comms-call-clock: unknown job ${job.name}`);
  if (!callId || !tenantMeta || (env !== "live" && env !== "sandbox")) {
    throw new Error("comms-call-clock requires callId + a live or sandbox tenant");
  }
  return registry.withTenantConnection(tenantMeta, env, (c) => run(c, { callId, tenantMeta, env, ...more }));
};
