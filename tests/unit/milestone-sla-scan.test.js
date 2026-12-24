/**
 * The twice-daily scan of the files (24/12/2026): looks at each open file, then
 * tells people what became late, once for the whole company.
 *
 * One file that cannot be planned used to stop the scan, so every file after it
 * kept yesterday's dates and nobody was told of anything.
 */
"use strict";

const mockRecalculate = jest.fn();
jest.mock("../../src/modules/operations/milestone/milestone.service", () => ({ recalculate: (...a) => mockRecalculate(...a) }));
const mockTell = jest.fn();
jest.mock("../../src/modules/operations/milestone/milestone.late", () => ({ tell: (...a) => mockTell(...a) }));
const mockSweep = jest.fn(async () => ({ deleted: 0 }));
jest.mock("../../src/modules/operations/operations_file/operations_file.service", () => ({ sweepDrafts: (...a) => mockSweep(...a) }));
const mockConnection = { query: jest.fn() };
jest.mock("../../src/services/tenant/registry.service", () => ({ withTenantConnection: jest.fn(async (_m, _e, fn) => fn(mockConnection)) }));

const scan = require("../../src/jobs/handlers/milestone-sla");

const tenantMeta = { db_name: "tenant_x" };

beforeEach(() => {
  jest.clearAllMocks();
  mockConnection.query.mockResolvedValue({ rows: [{ dossier_id: "d-1" }, { dossier_id: "d-2" }, { dossier_id: "d-3" }] });
  mockRecalculate.mockResolvedValue({});
  mockTell.mockResolvedValue({ news: 2, told: 1 });
});

it("looks at every open file, then tells people once", async () => {
  await expect(scan({ data: { tenantMeta, env: "live" } })).resolves.toMatchObject({ scanned: 3, failed: 0, news: 2, told: 1 });
  expect(mockRecalculate.mock.calls.map(([, a]) => a.dossierId)).toEqual(["d-1", "d-2", "d-3"]);
  expect(mockTell).toHaveBeenCalledTimes(1);
  expect(mockTell.mock.invocationCallOrder[0]).toBeGreaterThan(mockRecalculate.mock.invocationCallOrder[2]);
});

it("a file that cannot be planned stops neither the others nor the telling", async () => {
  mockRecalculate.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error("no template")).mockResolvedValueOnce({});
  await expect(scan({ data: { tenantMeta } })).resolves.toMatchObject({ scanned: 2, failed: 1, told: 1 });
  expect(mockTell).toHaveBeenCalledTimes(1);
});

it("the emails go out through the queue of this company, in this environment", async () => {
  await scan({ data: { tenantMeta, env: "live" } });
  expect(mockTell).toHaveBeenCalledWith(mockConnection, { ctx: { tenantMeta, env: "live" } });
});

it("without a company there is nothing to scan", async () => {
  await expect(scan({ data: {} })).rejects.toThrow(/tenantMeta/);
});
