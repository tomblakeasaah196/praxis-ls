import { describe, expect, it } from "vitest";
import { ADVANCE_CLEARABLE, CONTRACT_TERMS_CLEARABLE, HR_RULE_CLEARABLE, VACANCY_CLEARABLE } from "./clear-on-edit";
import { held, withClears } from "@/lib/clear-on-edit";

describe("withClears", () => {
  it("sends null for a field the operator emptied", () => {
    const out = withClears({ note: undefined }, { note: "Agreed by phone" }, ["note"]);
    expect(out).toEqual({ note: null });
  });

  it("leaves a field absent when the record never held it", () => {
    const out = withClears({ note: undefined }, { note: null }, ["note"]);
    expect(out).toEqual({ note: undefined });
    expect(withClears({ note: undefined }, { note: "  " }, ["note"])).toEqual({ note: undefined });
  });

  it("never clears a field the caller could not see (absent on the record)", () => {
    const out = withClears({ salary_min: undefined }, {}, ["salary_min"]);
    expect(out.salary_min).toBeUndefined();
  });

  it("keeps a value the operator typed", () => {
    const out = withClears({ note: "New" }, { note: "Old" }, ["note"]);
    expect(out).toEqual({ note: "New" });
  });

  it("counts a zero as held", () => {
    expect(held(0)).toBe(true);
    expect(withClears({ n: undefined }, { n: 0 }, ["n"])).toEqual({ n: null });
  });

  it("only touches the keys it is told are clearable", () => {
    const out = withClears({ title: undefined }, { title: "Driver" }, []);
    expect(out.title).toBeUndefined();
  });
});

/* The forms build their body with `value || undefined`; these pin what each
 * one then sends for an emptied field. */
describe("the HR edit forms", () => {
  it("salary advance: an emptied note is cleared", () => {
    const body = { instalments: 3, instalment_amount: 40000, first_period_code: "2026-12", note: undefined };
    const out = withClears(body, { note: "Agreed with the DG" }, ADVANCE_CLEARABLE);
    expect(out).toMatchObject({ instalments: 3, note: null });
  });

  it("contract terms: emptied terms are cleared, the currency and title never", () => {
    const before = {
      title: "Employment contract",
      job_title: "Driver",
      end_on: "2027-06-30",
      probation_months: 3,
      gross_salary: "250000.00",
      salary_currency: "XAF",
      notice_days: null,
    };
    const terms = {
      language: "fr" as const,
      job_title: undefined,
      end_on: undefined,
      probation_months: undefined,
      gross_salary: undefined,
      notice_days: undefined,
      salary_currency: undefined,
      title: undefined,
    };
    const out = withClears(terms, before, CONTRACT_TERMS_CLEARABLE);
    expect(out).toMatchObject({ job_title: null, end_on: null, probation_months: null, gross_salary: null });
    // Never held: stays absent. Not clearable: stays absent.
    expect(out.notice_days).toBeUndefined();
    expect(out.salary_currency).toBeUndefined();
    expect(out.title).toBeUndefined();
  });

  it("contract terms: the currency and the title are not in the clearable list", () => {
    expect(CONTRACT_TERMS_CLEARABLE).not.toContain("salary_currency");
    expect(CONTRACT_TERMS_CLEARABLE).not.toContain("title");
  });

  it("house rule: an emptied description is cleared, the name is not", () => {
    const out = withClears(
      { name: "Lateness", description: undefined },
      { name: "Lateness", description: "Clause 4.2" },
      HR_RULE_CLEARABLE,
    );
    expect(out).toEqual({ name: "Lateness", description: null });
  });

  it("vacancy: headcount (NOT NULL) is never cleared", () => {
    expect(VACANCY_CLEARABLE).not.toContain("headcount");
    expect(VACANCY_CLEARABLE).not.toContain("title");
  });
});
