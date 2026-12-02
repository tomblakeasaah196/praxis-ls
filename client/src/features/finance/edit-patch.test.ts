/**
 * Clearing a field on Edit Financing and Edit Expense actually clears it.
 *
 * Both forms turned a blank into "absent", and an absent key is "leave it
 * alone" to the PATCH, so an emptied lender name, interest rate, due date or
 * note came back on the next open. On edit an emptied field is now `null`, and
 * only when the record held a value.
 */
import { describe, it, expect } from "vitest";
import { debtPatch, officeExpenseNotesPatch } from "./edit-patch";
import type * as api from "@/lib/finance-api";

const debt = (over: Partial<api.DebtEngagement> = {}) =>
  ({
    debt_engagement_id: "d-1",
    entity_id: "ent-1",
    lender_kind: "BANK",
    lender_name: "Specimen Bank",
    principal: 1000000,
    interest_rate: 7.5,
    status: "ACTIVE",
    started_on: "2026-01-15",
    due_on: "2027-01-15",
    ...over,
  }) as api.DebtEngagement;

const draft = {
  lender_name: "Specimen Bank",
  interest_rate: "7.5",
  started_on: "2026-01-15",
  due_on: "2027-01-15",
};

describe("debtPatch", () => {
  it("sends null for every term the operator emptied", () => {
    const p = debtPatch(debt(), {
      lender_name: "  ",
      interest_rate: "",
      started_on: "",
      due_on: "",
    });
    expect(p).toEqual({
      lender_name: null,
      interest_rate: null,
      started_on: null,
      due_on: null,
    });
  });

  it("leaves out a blank the facility never held", () => {
    const p = debtPatch(debt({ lender_name: null, due_on: null }), {
      ...draft,
      lender_name: "",
      due_on: "",
    });
    // Absent (undefined drops out of the JSON body), not null.
    expect(p.lender_name).toBeUndefined();
    expect(p.due_on).toBeUndefined();
  });

  it("keeps a zero interest rate as a value, not a clear", () => {
    expect(debtPatch(debt(), { ...draft, interest_rate: "0" }).interest_rate).toBe(0);
  });

  it("sends what was typed unchanged", () => {
    expect(debtPatch(debt(), { ...draft, lender_name: "Other Bank" })).toEqual({
      lender_name: "Other Bank",
      interest_rate: 7.5,
      started_on: "2026-01-15",
      due_on: "2027-01-15",
    });
  });
});

describe("officeExpenseNotesPatch", () => {
  const row = { office_expense_id: "x-1", notes: "Paid at the counter" } as api.OfficeExpense;

  it("clears notes the operator emptied on a draft", () => {
    expect(officeExpenseNotesPatch(row, "   ")).toEqual({ notes: null });
  });

  it("leaves them out when there were none", () => {
    expect(officeExpenseNotesPatch({ ...row, notes: null }, "")).toEqual({ notes: undefined });
  });

  it("is plain absent on create", () => {
    expect(officeExpenseNotesPatch(null, "")).toEqual({ notes: undefined });
  });
});
