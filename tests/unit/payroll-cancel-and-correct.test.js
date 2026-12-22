"use strict";

/**
 * A mistake found after validation (owner, 22/12/2026): cancel and redo while
 * nobody is paid, correct on the next payslip once they are. And the two
 * doors that let a payroll go out wrong: figures that changed since it was
 * computed (PAY-13), and a deduction paused after it (PAY-13).
 */
jest.mock("../../src/modules/hr/payroll/payroll.repo");
jest.mock("../../src/modules/hr/payroll/salary_advance.service");
jest.mock("../../src/modules/hr/payroll/earning.repo");
jest.mock("../../src/modules/hr/payroll/payslip.seal");
jest.mock("../../src/modules/hr/payroll/payroll.prepare");
jest.mock("../../src/modules/finance/journal_entry/journal_entry.service");
jest.mock("../../src/modules/costing/cash_request/cash_request.service", () => ({ withdrawForSource: jest.fn(), stateForSource: jest.fn() }));
jest.mock("../../src/services/workflow/decisions");
jest.mock("../../src/services/workflow/pending-guard", () => ({ assertNoPendingChain: jest.fn() }));
jest.mock("../../src/shared/rbac/own-record", () => ({ assertNotOwn: jest.fn(async () => false) }));
jest.mock("../../src/shared/events/emit", () => ({ emitEvent: jest.fn(), audit: jest.fn(), resolveActorId: jest.fn(async (_c, id) => id || null) }));

const repo = require("../../src/modules/hr/payroll/payroll.repo");
const advances = require("../../src/modules/hr/payroll/salary_advance.service");
const earningRepo = require("../../src/modules/hr/payroll/earning.repo");
const payslipSeal = require("../../src/modules/hr/payroll/payslip.seal");
const prepared = require("../../src/modules/hr/payroll/payroll.prepare");
const journal = require("../../src/modules/finance/journal_entry/journal_entry.service");
const cashRequest = require("../../src/modules/costing/cash_request/cash_request.service");
const { assertNotOwn } = require("../../src/shared/rbac/own-record");
const { audit, resolveActorId } = require("../../src/shared/events/emit");
const { AppError } = require("../../src/utils/errors");
const service = require("../../src/modules/hr/payroll/payroll.service");

const actor = { user_id: "u-1" };
const run = (over = {}) => ({ payroll_run_id: "run-1", entity_id: "ent-1", period_code: "2027-01", status: "VALIDATED", entry_id: "je-1", ...over });
const items = [{ payroll_run_item_id: "it-1", employee_id: "e-1", gross: 300000, net_pay: 240000 }];
/** Outside a transaction, so `atomically` opens and closes its own. */
function fakeClient() {
  const said = [];
  return {
    said,
    query: jest.fn(async (sql) => {
      said.push(String(sql).trim().split(/\s+/)[0].toUpperCase());
      if (/^SAVEPOINT praxis_tx_probe/.test(sql)) throw Object.assign(new Error("no tx"), { code: "25P01" });
      return { rows: [] };
    }),
  };
}

beforeEach(() => {
  jest.resetAllMocks();
  resolveActorId.mockImplementation(async (_c, id) => id || null);
  repo.listItems.mockResolvedValue(items);
  repo.updateRun.mockImplementation(async (_c, id, patch) => ({ ...run(), payroll_run_id: id, ...patch }));
  journal.getPeriodForDate.mockResolvedValue({ status: "OPEN" });
  journal.reverseWithin.mockResolvedValue({ entry: { entry_id: "je-2" } });
  prepared.names.mockImplementation((xs) => xs.join(", "));
  prepared.changedSince.mockResolvedValue([]);
  advances.heldInRun.mockResolvedValue([]);
  assertNotOwn.mockResolvedValue(false);
});

describe("cancelling a validated payroll nobody was paid for", () => {
  it("undoes everything validation did, in one transaction, and opens the month again", async () => {
    const client = fakeClient();
    repo.findRunForUpdate.mockResolvedValue(run());
    const row = await service.cancelRun(client, { id: "run-1", reason: "Wrong bonus", actor });

    expect(cashRequest.withdrawForSource).toHaveBeenCalledWith(client, expect.objectContaining({ sourceKind: "PAYROLL", sourceId: "run-1" }));
    expect(journal.reverseWithin).toHaveBeenCalledWith(client, expect.objectContaining({ entryId: "je-1", entryDate: "2027-01-31", reason: "Payroll January 2027 cancelled: Wrong bonus" }));
    expect(advances.unapplyForRun).toHaveBeenCalledWith(client, { payrollRunId: "run-1", actor });
    expect(earningRepo.unapplyForRun).toHaveBeenCalledWith(client, "run-1");
    expect(payslipSeal.withdrawForRun).toHaveBeenCalledWith(client, expect.objectContaining({ itemIds: ["it-1"] }));
    expect(repo.deleteItems).toHaveBeenCalledWith(client, "run-1");
    expect(row).toMatchObject({ status: "OPEN", entry_id: null, cancel_reason: "Wrong bonus", cancelled_by: "u-1" });
    // The payslips are gone from the run, so the audit line carries them.
    expect(audit).toHaveBeenCalledWith(client, expect.objectContaining({
      action: "payroll.cancelled", before: expect.objectContaining({ payslips: [expect.objectContaining({ net_pay: 240000 })] }),
    }));
    expect(client.said).toContain("COMMIT");
  });

  it("changes nothing when some of it was paid", async () => {
    const client = fakeClient();
    repo.findRunForUpdate.mockResolvedValue(run());
    cashRequest.withdrawForSource.mockRejectedValue(new AppError("ALREADY_PAID", "paid", 409));
    await expect(service.cancelRun(client, { id: "run-1", reason: "x", actor })).rejects.toMatchObject({ code: "ALREADY_PAID" });
    expect(journal.reverseWithin).not.toHaveBeenCalled();
    expect(repo.deleteItems).not.toHaveBeenCalled();
    expect(client.said).toContain("ROLLBACK");
  });

  it("reverses today when the month is closed, and has nothing to reverse before the books start", async () => {
    repo.findRunForUpdate.mockResolvedValue(run());
    journal.getPeriodForDate.mockResolvedValue({ status: "CLOSED" });
    await service.cancelRun(fakeClient(), { id: "run-1", reason: "x", actor });
    expect(journal.reverseWithin.mock.calls[0][1].entryDate).toBe(new Date().toISOString().slice(0, 10));
    journal.reverseWithin.mockClear();
    repo.findRunForUpdate.mockResolvedValue(run({ entry_id: null }));
    await service.cancelRun(fakeClient(), { id: "run-1", reason: "x", actor });
    expect(journal.reverseWithin).not.toHaveBeenCalled();
  });

  it.each([["DISBURSED", "RUN_PAID"], ["COMPUTED", "INVALID_TRANSITION"], ["SUBMITTED", "INVALID_TRANSITION"]])("refuses a %s run", async (status, code) => {
    repo.findRunForUpdate.mockResolvedValue(run({ status }));
    await expect(service.cancelRun(fakeClient(), { id: "run-1", reason: "x", actor })).rejects.toMatchObject({ code });
  });

  it("needs a reason", async () => {
    await expect(service.cancelRun(fakeClient(), { id: "run-1", reason: "  ", actor })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });
});

describe("discarding a payroll started by mistake", () => {
  it.each(["OPEN", "COMPUTED"])("removes a %s run with its lines and proposed instalments", async (status) => {
    const client = fakeClient();
    repo.findRunForUpdate.mockResolvedValue(run({ status, entry_id: null }));
    await expect(service.discardRun(client, { id: "run-1", actor })).resolves.toMatchObject({ discarded: true });
    expect(advances.clearPending).toHaveBeenCalledWith(client, { payrollRunId: "run-1" });
    expect(repo.deleteRun).toHaveBeenCalledWith(client, "run-1");
  });

  it("keeps one that was submitted, or validated once", async () => {
    repo.findRunForUpdate.mockResolvedValue(run({ status: "SUBMITTED" }));
    await expect(service.discardRun(fakeClient(), { id: "run-1", actor })).rejects.toMatchObject({ code: "INVALID_TRANSITION" });
    repo.findRunForUpdate.mockResolvedValue(run({ status: "OPEN", cancelled_at: "2027-01-31" }));
    await expect(service.discardRun(fakeClient(), { id: "run-1", actor })).rejects.toMatchObject({ code: "RUN_ON_RECORD" });
    expect(repo.deleteRun).not.toHaveBeenCalled();
  });
});

describe("correcting a paid payslip on the next one", () => {
  const paid = (over = {}) => ({ payroll_run_item_id: "it-1", payroll_run_id: "run-1", employee_id: "e-1", employee_name: "Awa", entity_id: "ent-1", period_code: "2027-01", status: "DISBURSED", ...over });
  beforeEach(() => {
    repo.paidItem.mockResolvedValue(paid());
    repo.leftBefore.mockResolvedValue(false);
    earningRepo.nextPayMonth.mockResolvedValue("2027-02");
    earningRepo.upsertFromSource.mockResolvedValue({ employee_earning_id: "x-1" });
    advances.create.mockResolvedValue({ salary_advance_id: "plan-1" });
  });
  const correct = (over) => service.correct(fakeClient(), { runItemId: "it-1", kind: "ARREARS", amount: 50000, reason: "bonus", actor, ...over });

  it("pays arrears as taxed pay that names its month", async () => {
    await expect(correct()).resolves.toMatchObject({ kind: "ARREARS", pay_month: "2027-02" });
    expect(earningRepo.upsertFromSource).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "OTHER", label: "Arrears, January 2027", amount: 50000, period_code: "2027-02" }));
  });

  it("takes an overpayment back as a deduction, inside the legal limit like any other", async () => {
    await correct({ kind: "OVERPAYMENT", instalments: 2 });
    expect(advances.create).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      data: expect.objectContaining({ kind: "OVERPAYMENT", amount: 50000, instalments: 2, first_period_code: "2027-02", reason: "January 2027: bonus" }),
    }));
  });

  it("never lands in a month before the one it puts right", async () => {
    repo.paidItem.mockResolvedValue(paid({ period_code: "2027-12" }));
    await expect(correct()).resolves.toMatchObject({ pay_month: "2028-01" });
  });

  it("is refused before the payroll is paid, for a leaver with no payroll left, and for your own pay", async () => {
    repo.paidItem.mockResolvedValue(paid({ status: "VALIDATED" }));
    await expect(correct()).rejects.toMatchObject({ code: "RUN_NOT_PAID" });
    repo.paidItem.mockResolvedValue(paid());
    repo.leftBefore.mockResolvedValue(true);
    await expect(correct()).rejects.toMatchObject({ code: "NO_PAYROLL_LEFT" });
    assertNotOwn.mockRejectedValue(new AppError("OWN_RECORD", "own", 403));
    await expect(correct()).rejects.toMatchObject({ code: "OWN_RECORD" });
  });
});

describe("a payroll that no longer says what people are owed", () => {
  it("is not submitted, and names who changed", async () => {
    repo.findRun.mockResolvedValue(run({ status: "COMPUTED" }));
    prepared.changedSince.mockResolvedValue([{ employee_id: "e-1", employee_name: "Awa" }]);
    await expect(service.setStatus(fakeClient(), { id: "run-1", status: "SUBMITTED", actor }))
      .rejects.toMatchObject({ code: "RUN_OUT_OF_DATE", message: expect.stringContaining("Awa") });
    expect(repo.updateRun).not.toHaveBeenCalled();
  });

  it("says why it cannot be computed again as a refusal the page can translate", async () => {
    const refusal = new AppError("SALARY_CURRENCY", "Payroll is paid in XAF.", 422, { employees: ["Awa"] });
    repo.runWithTotals.mockResolvedValue(run({ status: "COMPUTED" }));
    repo.previousItems.mockResolvedValue({});
    repo.leftOff.mockResolvedValue([]);
    prepared.changedSince.mockRejectedValue(refusal);
    const page = await service.get(fakeClient(), "run-1");
    expect(page.changed).toEqual([]);
    expect(page.blocked).toEqual({ code: "SALARY_CURRENCY", message: "Payroll is paid in XAF.", fields: { employees: ["Awa"] } });

    // The Deductions tab says the same thing about the next payroll.
    advances.summary.mockResolvedValue({ outstanding: 5 });
    repo.entitiesWithDeductions.mockResolvedValue(["ent-1"]);
    earningRepo.nextPayMonth.mockResolvedValue("2027-02");
    prepared.prepare.mockRejectedValue(refusal);
    expect(await service.deductionsSummary(fakeClient())).toEqual({
      outstanding: 5, monthly: 0, next_period: "2027-02", monthly_error: { code: "SALARY_CURRENCY", message: "Payroll is paid in XAF.", fields: { employees: ["Awa"] } },
    });
  });

  it("is not validated while a deduction in it is paused", async () => {
    repo.findRunForUpdate.mockResolvedValue(run({ status: "APPROVED", entry_id: null }));
    advances.heldInRun.mockResolvedValue(["Awa"]);
    await expect(service.setStatus(fakeClient(), { id: "run-1", status: "VALIDATED", actor })).rejects.toMatchObject({ code: "DEDUCTION_ON_HOLD" });
    expect(journal.postWithin).not.toHaveBeenCalled();
  });
});
