/**
 * Worker job: the automatic "We received your application" email (HIR-43).
 *
 * After the application has committed, so a slow mail server never keeps a
 * candidate waiting and a refused email never costs them their application.
 * `candidate.receipt.deliver` stamps the row once the email has left, so a
 * retry after a crash sends nothing twice. A throw leaves it to BullMQ's
 * retries.
 *
 * LIVE ONLY: the careers page queues it for live roles and open applications,
 * and an application to a TEST role is never answered.
 *
 * Job data: { tenantMeta, applicantId, tenantName }.
 */
"use strict";
const registry = require("../../services/tenant/registry.service");
const receipt = require("../../modules/hr/candidate/candidate.receipt");

module.exports = async function applicationReceipt(job) {
  const { tenantMeta, applicantId, tenantName = "" } = job.data || {};
  if (!tenantMeta || !applicantId) throw new Error("application-receipt needs tenantMeta and applicantId");
  return registry.withTenantConnection(tenantMeta, "live", (c) =>
    receipt.deliver(c, { applicantId, tenantSlug: tenantMeta.slug || null, tenantName: tenantName || tenantMeta.display_name || "" }));
};
