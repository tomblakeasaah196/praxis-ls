/**
 * Worker job: fire one tenant's due follow-ups (§9.3).
 *
 * Reminders only — nothing here sends mail. Q24 forbids auto-send and §9.3
 * applies that to sequence steps as well.
 */
"use strict";

const registry = require("../../services/tenant/registry.service");
const followup = require("../../modules/mail/triage/followup.service");
const silence = require("../../modules/mail/triage/silence.service");

module.exports = async function mailFollowupSweep(job) {
  const { tenantMeta, env = "live" } = job.data || {};
  if (!tenantMeta) throw new Error("mail-followup-sweep job needs tenantMeta");
  const set = await registry.withTenantConnection(tenantMeta, env, (c) => followup.sweep(c));
  // After the ones people set themselves: a conversation somebody was just
  // reminded of is not reminded twice (MAI-09).
  const silent = await registry.withTenantConnection(tenantMeta, env, (c) => silence.sweep(c));
  return { ...set, silent };
};
