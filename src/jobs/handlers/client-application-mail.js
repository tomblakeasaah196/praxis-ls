/**
 * Worker job: the emails one Account Opening Form application owes (15620).
 *
 * The signed copy and the team's copy after it is signed; the decision after
 * it is approved, sent back or declined; the client portal invitation after it
 * is approved. `client_application.mail.deliver` stamps each email as it
 * leaves and sends only what has not, so a retry after a half-finished attempt
 * never sends one twice. A throw leaves the job to BullMQ's retries (five,
 * exponential); the application itself is already in the database.
 *
 * The environment is the one the change was made in: a TEST application's
 * emails are suppressed by the mail chain, as every TEST email is.
 *
 * Job data: { tenantMeta, env, applicationId, invite }.
 */
"use strict";
const registry = require("../../services/tenant/registry.service");
const mail = require("../../modules/master/client_application/client_application.mail");

module.exports = async function clientApplicationMail(job) {
  const { tenantMeta, env = "live", applicationId, invite = false } = job.data || {};
  if (!tenantMeta || !applicationId) throw new Error("client-application-mail needs tenantMeta and applicationId");
  return registry.withTenantConnection(tenantMeta, env === "sandbox" ? "sandbox" : "live", (c) =>
    mail.deliver(c, { applicationId, slug: tenantMeta.slug, invite, tenantName: tenantMeta.name || "" }));
};
