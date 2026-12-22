"use strict";

/**
 * A rejected payroll month can be started again (14790).
 *
 * One run per entity and period is a unique key and REJECTED is terminal, so
 * before this a month turned down at approval could never be paid: "Start
 * December run" answered "already exists" for ever. Reopening clears the
 * computed lines and the instalments the run had proposed, and keeps the same
 * row, so the rejection stays in the audit trail under the same reference.
 */

jest.mock("../../src/modules/hr/payroll/payroll.repo");
jest.mock("../../src/modules/hr/payroll/salary_advance.service");
jest.mock("../../src/shared/events/emit", () => ({ emitEvent: jest.fn(), audit: jest.fn() }));

const repo = require("../../src/modules/hr/payroll/payroll.repo");
const advances = require("../../src/modules/hr/payroll/salary_advance.service");
const { emitEvent, audit } = require("../../src/shared/events/emit");
const service = require("../../src/modules/hr/payroll/payroll.service");
const events = require("../../src/modules/hr/payroll/payroll.events");

const client = {};
const data = { entity_id: "ent-1", period_code: "2026-11" };
const actor = { user_id: "u-1" };

beforeEach(() => {
  jest.clearAllMocks();
  repo.entityForPayroll.mockResolvedValue({ legal_name: "Example SARL", country_code: "CM" });
});

describe("createRun on a month that already has a run", () => {
  it("reopens a rejected month on the same row, clearing what it computed", async () => {
    const rejected = { payroll_run_id: "run-9", ...data, status: "REJECTED", config_snapshot: { cnps_pension_rate: 0.042 } };
    repo.runByPeriod.mockResolvedValue(rejected);
    repo.updateRun.mockImplementation(async (_c, id, fields) => ({ ...rejected, ...fields, payroll_run_id: id }));

    const out = await service.createRun(client, { data, actor });

    expect(out).toMatchObject({ payroll_run_id: "run-9", status: "OPEN" });
    expect(repo.deleteItems).toHaveBeenCalledWith(client, "run-9");
    expect(advances.clearPending).toHaveBeenCalledWith(client, { payrollRunId: "run-9" });
    // The rates are snapshotted again at the next compute, not carried over.
    expect(repo.updateRun).toHaveBeenCalledWith(client, "run-9", { status: "OPEN", config_snapshot: {} });
    expect(repo.createRun).not.toHaveBeenCalled();
    expect(audit).toHaveBeenCalledWith(
      client,
      expect.objectContaining({ action: events.RUN_REOPENED, actorUserId: "u-1", entityRef: "payroll_run:run-9", before: rejected }),
    );
  });

  it("clears the lines before reopening, so a half-done reopen never shows stale payslips on an open run", async () => {
    const order = [];
    repo.runByPeriod.mockResolvedValue({ payroll_run_id: "run-9", ...data, status: "REJECTED" });
    repo.deleteItems.mockImplementation(async () => order.push("items"));
    advances.clearPending.mockImplementation(async () => order.push("instalments"));
    repo.updateRun.mockImplementation(async (_c, id) => {
      order.push("reopen");
      return { payroll_run_id: id, status: "OPEN" };
    });
    await service.createRun(client, { data, actor });
    expect(order).toEqual(["items", "instalments", "reopen"]);
  });

  it.each(["OPEN", "COMPUTED", "SUBMITTED", "APPROVED", "VALIDATED", "DISBURSED"])(
    "still refuses a second run when the month's run is %s",
    async (status) => {
      repo.runByPeriod.mockResolvedValue({ payroll_run_id: "run-1", ...data, status });
      await expect(service.createRun(client, { data, actor })).rejects.toMatchObject({ code: "RUN_EXISTS", status: 409 });
      expect(repo.deleteItems).not.toHaveBeenCalled();
      expect(repo.updateRun).not.toHaveBeenCalled();
    },
  );

  it("creates the run when the month has none", async () => {
    repo.runByPeriod.mockResolvedValue(null);
    repo.createRun.mockResolvedValue({ payroll_run_id: "run-new", ...data, status: "OPEN" });
    const out = await service.createRun(client, { data, actor });
    expect(out.payroll_run_id).toBe("run-new");
    expect(repo.createRun).toHaveBeenCalledWith(client, { ...data, status: "OPEN" });
    expect(emitEvent).toHaveBeenCalledWith(client, expect.objectContaining({ eventTypeKey: events.RUN_CREATED }));
  });
});
