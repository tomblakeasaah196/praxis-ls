/**
 * Worker job: one tenant's employee papers morning (15280). Recomputes every
 * person's papers status, reminds people of papers HR asked for, and reminds
 * whoever asked of a file waiting for its check. The rules are in
 * modules/master/employees/employees.papers.service (`morning`).
 *
 * Job data: { tenantMeta, env }.
 */
"use strict";
const registry = require("../../services/tenant/registry.service");
const papers = require("../../modules/master/employees/employees.papers.service");
const notifications = require("../../modules/notification/notification.service");
const { categoryFor } = require("../../shared/notifications/categories");
const { logger } = require("../../config/logger");

module.exports = async function employeePapers(job) {
  const { tenantMeta, env = "live" } = job.data || {};
  if (!tenantMeta) throw new Error("employee-papers job needs tenantMeta");
  const out = await registry.withTenantConnection(tenantMeta, env, (c) => papers.morning(c, {
    notify: async ({ userId, title, body, url, dedupeKey, about = null }) => {
      try {
        await notifications.notify(c, {
          userId, title, body, url, dedupeKey, about, entityRef: null,
          eventTypeKey: "employee.document_check_due", category: categoryFor("employee.document_check_due"),
        });
      } catch (err) {
        logger.warn({ err, userId }, "[employees] check reminder not delivered");
      }
    },
  }));
  if (out.reminded || out.hr_reminded || out.changed) logger.info({ tenant: tenantMeta.slug, env, ...out }, "[employees] papers morning run");
  return out;
};
