"use strict";
/**
 * Audit 08/12/2026, money: four places asked master/currency for a rate and
 * caught EVERY failure, falling back to a rate of 1. "No quote on file"
 * (NO_FX_RATE) is an ordinary state and keeps its documented fallback. Anything
 * else (a dropped connection, a bug in the lookup, a stored rate of 0) priced a
 * USD document at 1 XAF with only an info line. It must now propagate (costing,
 * cash request, transit order) or be reported as a fault (AI metering, which
 * must not fail the AI call it meters).
 */
jest.mock("../../src/modules/master/currency/currency.service", () => ({
  rateFor: jest.fn(),
  parityToXaf: jest.fn(() => null),
}));
jest.mock("../../src/modules/master/currency/currency.repo", () => ({
  getBaseCode: jest.fn(async () => "XAF"),
}));
jest.mock("../../src/shared/observability/error-reporter", () => ({
  report: jest.fn(() => Promise.resolve({ reported: false })),
}));

const currency = require("../../src/modules/master/currency/currency.service");
const { report } = require("../../src/shared/observability/error-reporter");
const cashRequest = require("../../src/modules/costing/cash_request/cash_request.service");
const costing = require("../../src/modules/costing/costing/costing.service");
const transitOrder = require("../../src/modules/operations/transit_order/transit_order.service");
const governance = require("../../src/modules/ai/governance/governance.service");

const noRate = () => Object.assign(new Error("No FX rate for USD->XAF"), { code: "NO_FX_RATE" });
const broken = () => Object.assign(new Error("Connection terminated unexpectedly"), { code: "57P01" });

beforeEach(() => {
  currency.rateFor.mockReset();
  report.mockClear();
});

describe("cash request: resolveMoney", () => {
  test("a real quote is used", async () => {
    currency.rateFor.mockResolvedValue({ rate: 600 });
    expect(await cashRequest.resolveMoney(null, { currency: "USD" })).toEqual({ currency: "USD", exchange_rate_to_xaf: 600 });
  });
  test("no quote on file keeps the documented fallback of 1", async () => {
    currency.rateFor.mockRejectedValue(noRate());
    expect(await cashRequest.resolveMoney(null, { currency: "USD" })).toEqual({ currency: "USD", exchange_rate_to_xaf: 1 });
  });
  test("any other failure is NOT priced at 1", async () => {
    currency.rateFor.mockRejectedValue(broken());
    await expect(cashRequest.resolveMoney(null, { currency: "USD" })).rejects.toThrow("Connection terminated");
  });
  test("a stored rate of 0 is NOT priced at 1", async () => {
    currency.rateFor.mockResolvedValue({ rate: 0 });
    await expect(cashRequest.resolveMoney(null, { currency: "USD" })).rejects.toThrow("unusable rate");
  });
});

describe("costing: resolveRate", () => {
  test("no quote on file keeps the documented fallback of 1", async () => {
    currency.rateFor.mockRejectedValue(noRate());
    expect(await costing.resolveRate(null, { currencyCode: "USD" })).toBe(1);
  });
  test("any other failure is NOT priced at 1", async () => {
    currency.rateFor.mockRejectedValue(broken());
    await expect(costing.resolveRate(null, { currencyCode: "USD" })).rejects.toThrow("Connection terminated");
  });
  test("a stored rate of 0 is NOT priced at 1", async () => {
    currency.rateFor.mockResolvedValue({ rate: 0 });
    await expect(costing.resolveRate(null, { currencyCode: "USD" })).rejects.toThrow("unusable rate");
  });
});

describe("transit order: fxToXaf", () => {
  test("no quote either way is null (the form shows the gap)", async () => {
    currency.rateFor.mockRejectedValue(noRate());
    expect(await transitOrder.fxToXaf(null, "USD")).toBeNull();
  });
  test("the inverse quote is used when the direct one is missing", async () => {
    currency.rateFor.mockRejectedValueOnce(noRate()).mockResolvedValueOnce({ rate: 0.002, source: "feed", as_of_date: "2026-12-08" });
    expect(await transitOrder.fxToXaf(null, "USD")).toMatchObject({ rate: 500 });
  });
  test("any other failure propagates", async () => {
    currency.rateFor.mockRejectedValue(broken());
    await expect(transitOrder.fxToXaf(null, "USD")).rejects.toThrow("Connection terminated");
  });
});

describe("AI metering: nativeToBase", () => {
  test("no quote on file is quiet", async () => {
    currency.rateFor.mockRejectedValue(noRate());
    expect(await governance.nativeToBase(null, { amount: 10, code: "USD", date: "2026-12-08" })).toBe(0);
    expect(report).not.toHaveBeenCalled();
  });
  test("any other failure is reported as a fault, and metering carries on", async () => {
    currency.rateFor.mockRejectedValue(broken());
    expect(await governance.nativeToBase(null, { amount: 10, code: "USD", date: "2026-12-08" })).toBe(0);
    expect(report).toHaveBeenCalledWith(expect.objectContaining({ code: "57P01" }), expect.objectContaining({ severity: "error" }));
  });
});
