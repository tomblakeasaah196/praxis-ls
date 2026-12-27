"use strict";

/**
 * What the log says when money does not move (E2E-109).
 *
 * A reversal on a day with no open month was refused as it should be, and stood
 * in the log as a fault, at the level that wakes somebody. A refusal is the app
 * working: a warning, with the same facts on the line.
 */

const mockLogger = { info: jest.fn(), warn: jest.fn(), error: jest.fn() };
jest.mock("../../src/config/logger", () => ({ logger: mockLogger }));

const { withMoneyLog, moneyFail } = require("../../src/shared/observability/money-log");
const { AppError } = require("../../src/utils/errors");

beforeEach(() => Object.values(mockLogger).forEach((fn) => fn.mockClear()));

const run = (err) => withMoneyLog("entry.reversed", { doc: "JE-1", amount: "1500.00" }, async () => { throw err; });

test("a refusal is a warning that still says which document, how much and why", async () => {
  const refusal = new AppError("NO_PERIOD", "The books have no month for 27/12/2026.", 422);
  await expect(run(refusal)).rejects.toBe(refusal);
  expect(mockLogger.error).not.toHaveBeenCalled();
  expect(mockLogger.warn).toHaveBeenCalledWith(
    expect.objectContaining({ money_event: "entry.reversed", outcome: "refused", err_code: "NO_PERIOD", doc: "JE-1", amount: 1500 }),
    "entry.reversed refused",
  );
});

test.each([
  ["our own code breaking", new TypeError("Cannot read properties of undefined")],
  ["the database", Object.assign(new Error("deadlock detected"), { code: "40P01" })],
  ["an error of ours that is a fault", new AppError("LEDGER_UNBALANCED", "The entry does not balance.", 500)],
])("%s is an error", async (_what, err) => {
  await expect(run(err)).rejects.toBe(err);
  expect(mockLogger.warn).not.toHaveBeenCalled();
  expect(mockLogger.error).toHaveBeenCalledWith(expect.objectContaining({ outcome: "failed" }), "entry.reversed failed");
});

test("a failure with no error at all is still written down", () => {
  moneyFail("invoice.posted", null);
  expect(mockLogger.error).toHaveBeenCalledWith(expect.objectContaining({ outcome: "failed", err_code: null }), "invoice.posted failed");
});
