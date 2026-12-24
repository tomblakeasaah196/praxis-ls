/**
 * Worker job: the milestone SLA scan (MOD-31).
 *
 * Runs twice a day by default, 06:00 and 18:00 on the company's clock. It looks at
 * every open file again, so a schedule that went stale against the calendar is put
 * right, and then tells people what became late since they were last told
 * (milestone.late: who, once, and in one message).
 *
 * It also clears the drafts nobody finished: a New File window closed half-way
 * leaves one behind, in no list, and the sweep written for them had never been
 * given a clock. Two days old and with no document attached, or it stays.
 *
 * Job data: { tenantMeta, env }. The per-tenant fan-out is milestone-sla-scheduler.
 */
"use strict";

const registry = require("../../services/tenant/registry.service");
const milestone = require("../../modules/operations/milestone/milestone.service");
const late = require("../../modules/operations/milestone/milestone.late");
const operationsFile = require("../../modules/operations/operations_file/operations_file.service");
const { logger } = require("../../config/logger");

async function scanTenant(client, ctx = {}) {
  const open = await client.query(
    "SELECT DISTINCT dossier_id FROM milestone_instance mi " +
      " WHERE mi.status <> 'DONE' " +
      "   AND EXISTS (SELECT 1 FROM dossier_visible d WHERE d.dossier_id = mi.dossier_id " +
      "                 AND d.status NOT IN ('COMPLETED','CANCELLED'))",
  );

  let scanned = 0;
  let failed = 0;
  for (const { dossier_id: dossierId } of open.rows) {
    try {
      await milestone.recalculate(client, { dossierId, trigger: "SCAN", actor: { user_id: null } });
      scanned += 1;
    } catch (err) {
      // One file that cannot be planned keeps its dates and does not stop the
      // others from being looked at, nor anybody from being told.
      failed += 1;
      logger.error({ err, dossierId }, "[milestone] a file could not be scanned");
    }
  }
  return { scanned, failed, ...(await late.tell(client, { ctx })) };
}

module.exports = async function milestoneSla(job) {
  const { tenantMeta, env = "live" } = job.data || {};
  if (!tenantMeta) throw new Error("milestone-sla job needs tenantMeta");
  const result = await registry.withTenantConnection(tenantMeta, env, async (c) => {
    const scan = await scanTenant(c, { tenantMeta, env });
    const { deleted } = await operationsFile.sweepDrafts(c);
    return { ...scan, drafts_cleared: deleted };
  });
  logger.debug({ tenant: tenantMeta.db_name, env, ...result }, "[milestone] SLA scan");
  return result;
};

module.exports.scanTenant = scanTenant;
