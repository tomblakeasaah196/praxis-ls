"use strict";
/**
 * The discipline morning run (15682): one job for each company and each data
 * environment, and one pass that ends suspensions and leaves nobody exempt with
 * a lateness query to answer.
 */
jest.mock("../../src/jobs/queue-producer", () => ({ enqueue: jest.fn() }));
jest.mock("../../src/services/tenant/registry.service", () => ({ listActiveTenants: jest.fn(), withTenantConnection: jest.fn((_m, _e, fn) => fn("client")) }));
jest.mock("../../src/modules/hr/hr_sanction/hr_sanction.service", () => ({ endSuspensions: jest.fn(async () => 2) }));
jest.mock("../../src/modules/hr/hr_discipline/hr_discipline.exemption", () => ({ settleExempt: jest.fn(async () => ({ queries: 1, warnings: 0 })) }));

const { enqueue } = require("../../src/jobs/queue-producer");
const registry = require("../../src/services/tenant/registry.service");

test("fans out to TEST only where the company has one", async () => {
  registry.listActiveTenants.mockResolvedValue([{ db_name: "a", sandbox_schema: "sandbox" }, { db_name: "b" }]);
  await expect(require("../../src/jobs/handlers/discipline-morning-scheduler")()).resolves.toEqual({ tenants: 2, enqueued: 3 });
  expect(enqueue.mock.calls.map((c) => [c[0], c[2].tenantMeta.db_name, c[2].env])).toEqual([
    ["discipline-morning", "a", "live"], ["discipline-morning", "a", "sandbox"], ["discipline-morning", "b", "live"],
  ]);
  const ids = enqueue.mock.calls.map((c) => c[3].jobId);
  expect(new Set(ids).size).toBe(3);
});

test("one company: suspensions end, then the exempt are settled", async () => {
  const meta = { slug: "a", db_name: "a" };
  await expect(require("../../src/jobs/handlers/discipline-morning")({ data: { tenantMeta: meta, env: "live" } }))
    .resolves.toEqual({ ended: 2, queries: 1, warnings: 0 });
  expect(registry.withTenantConnection).toHaveBeenCalledWith(meta, "live", expect.any(Function));
});
