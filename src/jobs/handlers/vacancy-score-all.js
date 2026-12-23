/**
 * Worker job: re-score everyone still in the running on one vacancy (15660).
 *
 * The recruiter's press records the run and answers at once; this does it. One
 * AI read per candidate, each on its own borrowed connection, with the count
 * written after every one so the page can show it moving.
 *
 * A retry (the worker was lost half way) carries on: candidates scored since
 * the run began are skipped, because those reads are already paid for. A run
 * that is no longer RUNNING is left alone, so a job delivered twice does
 * nothing the second time.
 *
 * Job data: { tenantMeta, env, runId, actorUserId }.
 */
"use strict";
const registry = require("../../services/tenant/registry.service");
const vacancies = require("../../modules/hr/vacancy/vacancy.service");

module.exports = async function vacancyScoreAll(job) {
  const { tenantMeta, env = "live", runId, actorUserId = null } = job.data || {};
  if (!tenantMeta || !runId) throw new Error("vacancy-score-all needs tenantMeta and runId");
  const withClient = (fn) =>
    registry.withTenantConnection(tenantMeta, env === "sandbox" ? "sandbox" : "live", fn);
  return vacancies.runScoreAll(withClient, { runId, actor: { user_id: actorUserId } });
};
