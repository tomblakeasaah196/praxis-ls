"use strict";

/**
 * A payroll posting that fails stops the step, and says why (PAY-03); a run
 * that missed its entry can be posted afterwards, once (PAY-01).
 *
 * On 10/12/2026 the November TEST run reached Paid with no ledger entry:
 * tryPost caught "No journal for OD", logged it and returned null, and the run
 * moved on with nothing on screen. Validation now posts inside its own
 * transaction, into the Payroll journal, and a refusal throws
 * PAYROLL_NOT_POSTED in words a payroll officer can act on.
 */

jest.mock("../../src/modules/hr/payroll/payroll.repo");
jest.mock("../../src/modules/hr/payroll/salary_advance.service");
jest.mock("../../src/modules/hr/payroll/earning.repo");
jest.mock("../../src/modules/hr/payroll/payslip.seal");
jest.mock("../../src/modules/finance/journal_entry/journal_entry.service");
jest.mock("../../src/services/workflow/decisions");
jest.mock("../../src/services/workflow/pending-guard", () => ({ assertNoPendingChain: jest.fn() }));
jest.mock("../../src/shared/events/emit", () => ({ emitEvent: jest.fn(), audit: jest.fn() }));

const repo = require("../../src/modules/hr/payroll/payroll.repo");
const advances = require("../../src/modules/hr/payroll/salary_advance.service");
const payslipSeal = require("../../src/modules/hr/payroll/payslip.seal");
const journal = require("../../src/modules/finance/journal_entry/journal_entry.service");
const { audit } = require("../../src/shared/events/emit");
const { AppError } = require("../../src/utils/errors");
const service = require("../../src/modules/hr/payroll/payroll.service");
const posting = require("../../src/modules/hr/payroll/payroll.posting");
const events = require("../../src/modules/hr/payroll/payroll.events");

/** A connection that records what was said to it. The probe SAVEPOINT fails
 *  as it does outside a transaction, so `atomically` opens its own. */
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

const item = {
  employee_id: "e-1",
  gross: 500000,
  net_pay: 400000,
  breakdown: {
    gross: 500000,
    net_pay: 400000,
    total_employer_charges: 80000,
    employee: { cnps_pension: 21000, irpp: 50000, cac: 5000, cfc: 5000, rav: 5850, tdl: 2250 },
    employer: { pension: 21000, family: 35000, injury: 8750, cfc: 7500, fne: 5000 },
    post_tax_deductions: [],
  },
};
const approved = (period = "2027-01") => ({ payroll_run_id: "run-1", entity_id: "ent-1", period_code: period, status: "APPROVED", entry_id: null });
const actor = { user_id: "u-1" };

beforeEach(() => {
  jest.clearAllMocks();
  repo.listItems.mockResolvedValue([item]);
  repo.updateRun.mockImplementation(async (_c, id, patch) => ({ ...approved(), payroll_run_id: id, ...patch }));
  journal.booksStart.mockResolvedValue("2027-01-01");
  advances.heldInRun.mockResolvedValue([]);
  payslipSeal.settleForRun.mockResolvedValue(null);
  payslipSeal.sealRun.mockResolvedValue({ sealed: 0, failed: 0, reason: null });
});

describe("validating a run posts it, or does not move", () => {
  it("posts to the Payroll journal inside the validation's transaction", async () => {
    const client = fakeClient();
    repo.findRunForUpdate.mockResolvedValue(approved());
    journal.postWithin.mockResolvedValue({ entry: { entry_id: "je-1" } });

    const row = await service.setStatus(client, { id: "run-1", status: "VALIDATED", actor });

    expect(journal.postWithin).toHaveBeenCalledWith(client, expect.objectContaining({
      journalCode: "PAIE", entityId: "ent-1", entryDate: "2027-01-31", sourceDocRef: "payroll_run:run-1",
    }));
    expect(journal.post).not.toHaveBeenCalled();
    expect(repo.updateRun).toHaveBeenCalledWith(client, "run-1", { status: "VALIDATED", entry_id: "je-1" });
    expect(row.status).toBe("VALIDATED");
    expect(client.said).toContain("BEGIN");
    expect(client.said).toContain("COMMIT");
  });

  it("refuses the validation, in plain words, when the posting fails, and rolls everything back", async () => {
    const client = fakeClient();
    repo.findRunForUpdate.mockResolvedValue(approved());
    journal.postWithin.mockRejectedValue(new AppError("NO_PERIOD", "No accounting period covers 2027-01-31", 422));

    await expect(service.setStatus(client, { id: "run-1", status: "VALIDATED", actor })).rejects.toMatchObject({
      code: "PAYROLL_NOT_POSTED",
      status: 422,
      message: expect.stringContaining("no accounting month for January 2027"),
    });
    expect(repo.updateRun).not.toHaveBeenCalled();
    expect(advances.applyForRun).not.toHaveBeenCalled();
    expect(payslipSeal.sealRun).not.toHaveBeenCalled();
    expect(client.said).toContain("ROLLBACK");
    expect(client.said).not.toContain("COMMIT");
  });

  it("refuses when the company has no books at all", async () => {
    repo.findRunForUpdate.mockResolvedValue(approved());
    journal.booksStart.mockResolvedValue(null);
    await expect(service.setStatus(fakeClient(), { id: "run-1", status: "VALIDATED", actor })).rejects.toMatchObject({
      code: "PAYROLL_NOT_POSTED",
      message: expect.stringContaining("books are not set up"),
    });
    expect(journal.postWithin).not.toHaveBeenCalled();
    expect(repo.updateRun).not.toHaveBeenCalled();
  });

  it("validates a month before the books start without an entry (owner, 10/12/2026)", async () => {
    repo.findRunForUpdate.mockResolvedValue(approved("2026-12"));
    const row = await service.setStatus(fakeClient(), { id: "run-1", status: "VALIDATED", actor });
    expect(journal.postWithin).not.toHaveBeenCalled();
    expect(repo.updateRun).toHaveBeenCalledWith(expect.anything(), "run-1", { status: "VALIDATED" });
    expect(row.status).toBe("VALIDATED");
  });

  it("locks the run it validates, so two validations cannot post twice", async () => {
    repo.findRunForUpdate.mockResolvedValue({ ...approved(), status: "VALIDATED" });
    await expect(service.setStatus(fakeClient(), { id: "run-1", status: "VALIDATED", actor })).rejects.toMatchObject({ code: "INVALID_TRANSITION" });
    expect(repo.findRun).not.toHaveBeenCalled();
    expect(journal.postWithin).not.toHaveBeenCalled();
  });
});

describe("Post to the Ledger, for a run that missed its entry", () => {
  const missed = (over = {}) => ({ ...approved(), status: "DISBURSED", ...over });

  it("posts it once and links the entry", async () => {
    repo.findRunForUpdate.mockResolvedValue(missed());
    repo.entryForRun.mockResolvedValue(null);
    journal.postWithin.mockResolvedValue({ entry: { entry_id: "je-7" } });
    const row = await service.postMissed(fakeClient(), { id: "run-1", actor });
    expect(row.entry_id).toBe("je-7");
    expect(repo.updateRun).toHaveBeenCalledWith(expect.anything(), "run-1", { entry_id: "je-7" });
    expect(audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ action: events.POSTED }));
  });

  it("refuses a run already posted", async () => {
    repo.findRunForUpdate.mockResolvedValue(missed({ entry_id: "je-1" }));
    await expect(service.postMissed(fakeClient(), { id: "run-1", actor })).rejects.toMatchObject({ code: "ALREADY_POSTED", status: 409 });
    expect(journal.postWithin).not.toHaveBeenCalled();
  });

  it("links an entry already written for the run instead of posting it twice", async () => {
    repo.findRunForUpdate.mockResolvedValue(missed());
    repo.entryForRun.mockResolvedValue("je-old");
    const row = await service.postMissed(fakeClient(), { id: "run-1", actor });
    expect(journal.postWithin).not.toHaveBeenCalled();
    expect(row.entry_id).toBe("je-old");
  });

  it("refuses a month before the books start, saying so", async () => {
    repo.findRunForUpdate.mockResolvedValue(missed({ period_code: "2026-11" }));
    repo.entryForRun.mockResolvedValue(null);
    await expect(service.postMissed(fakeClient(), { id: "run-1", actor })).rejects.toMatchObject({
      code: "BEFORE_BOOKS",
      message: "November 2026 is before this company's books start on 01/01/2027, so it is not posted to the ledger. Its amounts belong in the opening balances.",
    });
    expect(repo.updateRun).not.toHaveBeenCalled();
  });

  it.each(["OPEN", "COMPUTED", "SUBMITTED", "APPROVED", "REJECTED"])("refuses a %s run: validating is what posts it", async (status) => {
    repo.findRunForUpdate.mockResolvedValue(missed({ status }));
    await expect(service.postMissed(fakeClient(), { id: "run-1", actor })).rejects.toMatchObject({ code: "RUN_NOT_VALIDATED" });
  });
});

describe("the words", () => {
  it("names the journal, the month and the fix, and never an engine code", () => {
    for (const code of ["NO_BOOKS", "UNKNOWN_JOURNAL", "NO_PERIOD", "PERIOD_NOT_OPEN", "SOMETHING_ELSE"]) {
      const text = posting.refusal(code, { month: "January 2027" });
      expect(text).toMatch(/The run was not validated and nothing was changed\.$/);
      expect(text).not.toMatch(/[A-Z]{2,}_[A-Z]+/);
      expect(text).not.toMatch(/—|--/);
    }
    expect(posting.refusal("PERIOD_NOT_OPEN", { month: "March 2027" })).toContain("March 2027 is closed in the books");
  });

  it("names the account the chart refuses", () => {
    const err = new Error("account 4471 is not postable (KB §23.3)");
    expect(posting.refusal(undefined, { err })).toContain("account 4471 cannot take entries");
  });

  it("reads a month and posts payroll to PAIE", () => {
    expect(posting.monthLabel("2026-11")).toBe("November 2026");
    expect(posting.JOURNAL).toBe("PAIE");
  });
});
