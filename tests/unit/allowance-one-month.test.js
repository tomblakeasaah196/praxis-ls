"use strict";
/**
 * An allowance for one month only (PPL-05): it carries the month it is paid in,
 * that month must still be to pay, and it is paid in that month and no other.
 */
jest.mock("../../src/shared/events/emit", () => ({
  emitEvent: jest.fn(async () => null),
  audit: jest.fn(async () => null),
  resolveActorId: jest.fn(async () => null),
}));
const repo = require("../../src/modules/master/employees/employees.repo");
const service = require("../../src/modules/master/employees/employees.service");
const { buildInputs } = require("../../src/modules/hr/payroll/payroll.inputs");

const LINE = { label: "Relocation", kind: "ALLOWANCE", amount: 60000, periodicity: "ONE_OFF", effective_on: "2026-12-01" };
const refused = (p) => p.then(() => null, (e) => e.code);

beforeEach(() => {
  jest.spyOn(repo, "getBare").mockResolvedValue({ employee_id: "e", entity_id: "co", base_salary: 300000 });
  jest.spyOn(repo, "insertAllowance").mockImplementation(async (_c, row) => row);
  jest.spyOn(repo, "payrollDone").mockResolvedValue(false);
});
afterEach(() => jest.restoreAllMocks());

test("it needs its month", async () => {
  expect(await refused(service.addAllowance({}, { id: "e", body: { ...LINE, effective_on: null } }))).toBe("ALLOWANCE_NEEDS_MONTH");
  expect(repo.insertAllowance).not.toHaveBeenCalled();
});

test("a month whose payroll is validated is refused, because nothing would pay it", async () => {
  repo.payrollDone.mockResolvedValue(true);
  expect(await refused(service.addAllowance({}, { id: "e", body: LINE }))).toBe("MONTH_ALREADY_PAID");
  expect(repo.payrollDone).toHaveBeenCalledWith({}, "co", "2026-12");
  // An allowance for every month asks nothing of the kind.
  await service.addAllowance({}, { id: "e", body: { ...LINE, periodicity: "MONTHLY", effective_on: null } });
  expect(repo.insertAllowance).toHaveBeenCalledTimes(1);
});

test("payroll pays it in that month, in full, and in no other", () => {
  const emp = { base_salary: 300000, hired_on: "2026-12-16" };
  const paid = (periodCode) => buildInputs({ emp, periodCode, allowances: [LINE] }).opts.earnings.filter((l) => l.label === "Relocation").map((l) => l.amount);
  expect(paid("2026-12")).toEqual([60000]);
  expect(paid("2027-01")).toEqual([]);
});

test("the monthly gross leaves it out", async () => {
  jest.spyOn(repo, "listAllowances").mockResolvedValue([{ ...LINE, in_gross: true }, { label: "Transport", kind: "ALLOWANCE", amount: 25000, periodicity: "MONTHLY", in_gross: true }]);
  const pay = await service.pay({}, "e");
  expect(pay.monthly_gross).toBe(325000);
  expect(pay.lines).toHaveLength(2);
});
