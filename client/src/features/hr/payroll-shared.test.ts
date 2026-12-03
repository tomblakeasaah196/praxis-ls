/**
 * What Current Run decides per entity, and how a month and an amount are
 * written (14790). The decisions are the ones a wrong answer costs: a card that
 * offers the month after a rejected one leaves that month unpaid, and a run on
 * an entity the list does not carry must still be visible or it stays open.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { setLang } from "@/lib/i18n";
import type * as api from "@/lib/hr-api";
import {
  entityPlans,
  francs,
  legalWarningFor,
  nextPeriodCode,
  periodLabel,
  thisMonth,
} from "./payroll-shared";

const run = (over: Partial<api.PayrollRun>): api.PayrollRun =>
  ({
    payroll_run_id: "r",
    entity_id: "ent-1",
    period_code: "2026-10",
    status: "DISBURSED",
    ...over,
  }) as api.PayrollRun;

const ent = { entity_id: "ent-1", legal_name: "Acme Logistics SA" };

afterEach(() => {
  vi.useRealTimers();
  setLang("en");
});

describe("entityPlans", () => {
  it("offers this month to an entity that has never run payroll", () => {
    const [p] = entityPlans([ent], []);
    expect(p.open).toBeNull();
    expect(p.last).toBeNull();
    expect(p.next).toBe(thisMonth());
  });

  it("finds the unfinished run and offers the month after the latest", () => {
    const runs = [
      run({ payroll_run_id: "a", period_code: "2026-09", status: "DISBURSED" }),
      run({ payroll_run_id: "b", period_code: "2026-11", status: "COMPUTED" }),
      run({ payroll_run_id: "c", period_code: "2026-10", status: "DISBURSED" }),
    ];
    const [p] = entityPlans([ent], runs);
    expect(p.open?.payroll_run_id).toBe("b");
    expect(p.last?.payroll_run_id).toBe("b");
    expect(p.next).toBe("2026-12");
  });

  it("offers a rejected month again rather than skipping it", () => {
    const [p] = entityPlans([ent], [run({ period_code: "2026-11", status: "REJECTED" })]);
    expect(p.open).toBeNull();
    expect(p.next).toBe("2026-11");
  });

  it("counts a validated run as unfinished until it is paid", () => {
    const [p] = entityPlans([ent], [run({ status: "VALIDATED" })]);
    expect(p.open?.status).toBe("VALIDATED");
  });

  it("gives a card to a run whose entity is not in the list", () => {
    const plans = entityPlans(
      [ent],
      [run({ entity_id: "ent-9", entity_name: "Branch Office", status: "SUBMITTED" })],
    );
    expect(plans).toHaveLength(2);
    const orphan = plans.find((p) => p.entity.entity_id === "ent-9");
    expect(orphan?.entity.legal_name).toBe("Branch Office");
    expect(orphan?.open?.status).toBe("SUBMITTED");
    // The listed entity is untouched by the other one's run.
    expect(plans.find((p) => p.entity.entity_id === "ent-1")?.last).toBeNull();
  });

  it("keeps each entity's runs to itself", () => {
    const plans = entityPlans(
      [ent, { entity_id: "ent-2", legal_name: "Acme Douala" }],
      [run({ entity_id: "ent-1", period_code: "2026-11" }), run({ entity_id: "ent-2", period_code: "2026-08" })],
    );
    expect(plans.map((p) => p.next)).toEqual(["2026-12", "2026-09"]);
  });
});

describe("nextPeriodCode", () => {
  it("rolls December into January of the next year", () => {
    expect(nextPeriodCode("2026-12")).toBe("2027-01");
    expect(nextPeriodCode("2026-01")).toBe("2026-02");
    expect(nextPeriodCode("2026-09")).toBe("2026-10");
  });
});

describe("thisMonth", () => {
  it("is the calendar month, zero padded", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 2, 15, 12));
    expect(thisMonth()).toBe("2026-03");
  });
});

describe("periodLabel", () => {
  it("names the month and year in the reader's language", () => {
    expect(periodLabel("2026-12")).toBe("December 2026");
    setLang("fr");
    expect(periodLabel("2026-12")).toBe("décembre 2026");
  });

  it("does not drift into the previous month at a negative UTC offset", () => {
    // The first of the month at local midnight is the last day of the month
    // before in UTC west of Greenwich; the label is built in UTC so it holds.
    expect(periodLabel("2026-01")).toBe("January 2026");
  });

  it("passes an unreadable code through rather than inventing a month", () => {
    expect(periodLabel("")).toBe("");
    expect(periodLabel(null)).toBe("");
    expect(periodLabel("draft")).toBe("draft");
  });
});

describe("francs", () => {
  it("writes whole francs with the currency", () => {
    expect(francs(1234567.4)).toBe("1,234,567 XAF");
    expect(francs("450000.00")).toBe("450,000 XAF");
    expect(francs(null)).toBe("0 XAF");
  });
});

describe("legalWarningFor", () => {
  it("asks for a court order before a court attachment, whatever else is held", () => {
    expect(legalWarningFor("GARNISHMENT", "ASSIGNMENT")).toBe("COURT_ORDER_MISSING");
    expect(legalWarningFor("GARNISHMENT", "COURT_ORDER")).toBeNull();
  });

  it("asks for an instrument before an advance, a loan or a damage recovery", () => {
    for (const k of ["ADVANCE", "LOAN", "DAMAGE", "OVERPAYMENT", "OTHER"] as api.DeductionKind[]) {
      expect(legalWarningFor(k, "NONE")).toBe("NO_INSTRUMENT");
    }
  });

  it("lets an acompte through without one: it is pay already earned", () => {
    expect(legalWarningFor("ACOMPTE", "NONE")).toBeNull();
  });
});
