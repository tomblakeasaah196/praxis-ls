/**
 * HR edit forms can CLEAR an optional field, not only replace it.
 *
 * The salary-advance schedule, the contract terms, the house-rule editor and
 * the vacancy editor send `null` for a field the operator emptied. Their update
 * schemas used to refuse null (or, for a coerced number, turn it into 0), so
 * the forms left the key out and the API kept the old value.
 */
"use strict";

const payroll = require("../../src/modules/hr/payroll/payroll.validator");
const contract = require("../../src/modules/hr/hr_contract/hr_contract.validator");
const sop = require("../../src/modules/hr/sop_onboarding/sop_onboarding.validator");
const vacancy = require("../../src/modules/hr/vacancy/vacancy.validator");

const clears = (schema, field) => {
  const p = schema.safeParse({ [field]: null });
  expect(p.success).toBe(true);
  expect(p.data[field]).toBeNull();
};

describe("salary advance: the schedule's note", () => {
  test("null clears it", () => clears(payroll.schemas.advanceUpdate, "note"));
});

describe("contract terms", () => {
  test.each([
    "effective_on", "end_on", "professional_category", "job_title", "gross_salary",
    "probation_months", "notice_days", "working_hours", "place_of_work",
  ])("%s: null clears it", (field) => clears(contract.schemas.update, field));

  test("create still refuses a null term", () => {
    expect(contract.schemas.create.safeParse({ kind: "EMPLOYMENT", job_title: null }).success).toBe(false);
  });

  test("a bad value is still refused on update", () => {
    expect(contract.schemas.update.safeParse({ probation_months: 30 }).success).toBe(false);
    expect(contract.schemas.update.safeParse({ end_on: "31/12/2026" }).success).toBe(false);
  });
});

describe("house rule: the description", () => {
  test("null clears it", () => clears(sop.schemas.ruleUpdate, "description"));
});

describe("vacancy editor", () => {
  test.each([
    "description", "employment_type", "location", "experience_years_min",
    "salary_min", "salary_max", "closes_on",
  ])("%s: null clears it", (field) => clears(vacancy.schemas.update, field));

  test("a cleared salary bound stays null, it is not coerced to 0", () => {
    const p = vacancy.schemas.update.safeParse({ salary_min: null, salary_max: 500000 });
    expect(p.success).toBe(true);
    expect(p.data.salary_min).toBeNull();
  });

  test("the salary band is still checked", () => {
    expect(vacancy.schemas.update.safeParse({ salary_min: 10, salary_max: 5 }).success).toBe(false);
  });

  test("headcount cannot be cleared (NOT NULL DEFAULT 1)", () => {
    expect(vacancy.schemas.update.safeParse({ headcount: null }).success).toBe(false);
  });

  test("the AI update accepts the same clears", () => {
    const id = "11111111-1111-4111-8111-111111111111";
    expect(vacancy.schemas.aiUpdate.safeParse({ vacancy_id: id, closes_on: null }).success).toBe(true);
  });
});
