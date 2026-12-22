/**
 * Worker job: one company's first days and last days (15640). Whoever starts
 * today becomes Active, and a departure whose last working day has passed is
 * finished: the status, the login and the contract. The rules are in
 * modules/master/employees/employees.lifecycle (`morning`).
 *
 * Safe to run twice: a person already started or already gone is not found.
 *
 * Job data: { tenantMeta, env }.
 */
"use strict";
const registry = require("../../services/tenant/registry.service");
const lifecycle = require("../../modules/master/employees/employees.lifecycle");
const { logger } = require("../../config/logger");

module.exports = async function employeeLifecycle(job) {
  const { tenantMeta, env = "live" } = job.data || {};
  if (!tenantMeta) throw new Error("employee-lifecycle job needs tenantMeta");
  const out = await registry.withTenantConnection(tenantMeta, env, (c) => lifecycle.morning(c));
  if (out.started || out.left || out.failed) logger.info({ tenant: tenantMeta.slug, env, ...out }, "[employees] first days and last days");
  return out;
};
