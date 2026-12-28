/**
 * What the loan form holds, what it refuses and what it says a loan will cost,
 * all by the API's own rules and arithmetic.
 */
import { describe, expect, it } from "vitest";
import { check, draftOf, emptyDraft, endAfter, monthsBetween, NEW_PARTY, preview, readPasted, toInput, withCredit, withoutLeavers, type LoanDraft } from "./loan-form-model";
import type * as api from "@/lib/financing-api";

const ID = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const draft = (over: Partial<LoanDraft> = {}): LoanDraft => ({
  ...emptyDraft({ today: "2026-01-31", entity_id: ID(1) }), party_id: ID(2), principal: "1200000", interest_rate: "12", due_on: "2026-12-31", people: [ID(3)], ...over,
});

describe("a loan being recorded", () => {
  it("starts with reminders seven, three and one day before, and nobody to remind", () => {
    const d = emptyDraft({ today: "2026-01-31" });
    expect(d.reminders.map((r) => [r.timing, r.days_before])).toEqual([["BEFORE", "7"], ["BEFORE", "3"], ["BEFORE", "1"]]);
    expect(d.people).toEqual([]);
  });

  it("is refused while nobody is reminded, beside the people", () => {
    expect(check(draft({ people: [] }))).toMatchObject({ input: null, errors: { "remind.user_ids": expect.any(String) } });
    expect(check(draft()).errors).toEqual({});
  });

  it("asks for the lender, the amount and the rate, each beside its own box", () => {
    const { input, errors } = check(draft({ party_id: "", principal: "", interest_rate: "" }));
    expect(input).toBeNull();
    expect(Object.keys(errors).sort()).toEqual(["interest_rate", "party_id", "principal"]);
    expect(check(emptyDraft({ today: "2026-01-31" })).errors).toMatchObject({ entity_id: expect.any(String), due_on: expect.any(String), "remind.user_ids": expect.any(String) });
  });

  it("sends a new lender by name, and a known one by itself", () => {
    const party = { kind: "BANK" as const, name: " Example Bank ", contact_name: "", phone: "", email: "" };
    expect(toInput(draft({ party_id: NEW_PARTY, party }))).toMatchObject({ party_id: null, party: { kind: "BANK", name: "Example Bank", phone: null } });
    expect(toInput(draft({ party }))).toMatchObject({ party_id: ID(2), party: null });
  });

  it("sends no rate for a loan without interest, and no table for a credit line", () => {
    expect(toInput(draft({ interest_method: "NONE" }))).toMatchObject({ interest_rate: null });
    expect(toInput(withCredit(draft(), { facility: "CREDIT_LINE" }))).toMatchObject({ plan: "FREE", first_payment_on: null });
  });
});

describe("another kind of credit", () => {
  it("money we lend is a private loan, to someone who is not the bank we had chosen", () => {
    const d = withCredit(draft(), { direction: "LENT" });
    expect(d).toMatchObject({ direction: "LENT", facility: "PRIVATE_LOAN", party_id: "", principal: "1200000" });
    expect(d.party.kind).not.toBe("BANK");
  });

  it("nothing is kept back from a credit that brings no money in", () => {
    const fee = { kind: "ARRANGEMENT" as const, label: "", basis: "AMOUNT" as const, percent: "", minimum: "", amount: "50000", taken: "WITHHELD" as const, every: "ONCE" as const, first_due_on: "" };
    expect(withCredit(draft({ fees: [fee] }), { facility: "OVERDRAFT" }).fees[0].taken).toBe("APART");
    expect(withCredit(draft({ fees: [fee] }), { facility: "SPOT_LOAN" }).fees[0].taken).toBe("WITHHELD");
  });
});

describe("what it will cost, before it is saved", () => {
  it("adds the interest and the fees to what was borrowed", () => {
    const cost = preview(draft(), { decimals: 0 });
    expect(cost?.lines[0]).toMatchObject({ interest: 12000 });
    const interest = cost!.lines.reduce((a, l) => a + l.interest, 0);
    expect(cost?.figures.to_repay).toBe(1200000 + interest);
  });

  it("follows the bank's table once there is one", () => {
    const lines = [{ due_on: "2026-02-28", principal: "1200000", interest: "20000", fees: "1000" }];
    const cost = preview(draft({ lines }), { decimals: 0 });
    expect(cost?.figures.to_repay).toBe(1221000);
    expect(cost?.ours).toHaveLength(11);
  });

  it("says nothing until there is an amount", () => {
    expect(preview(draft({ principal: "" }), { decimals: 0 })).toBeNull();
  });
});

describe("how long it runs", () => {
  it("counts whole months, and ends on the last day of a shorter one", () => {
    expect(endAfter("2026-01-31", "1")).toBe("2026-02-28");
    expect(monthsBetween("2026-01-31", "2026-02-28")).toBe("1");
    expect(monthsBetween("2026-01-31", "2026-03-15")).toBe("");
    expect(endAfter("2026-01-31", "0")).toBe("");
  });
});

describe("a table pasted from the bank's paper", () => {
  it("reads a date and three amounts from each line, however they are written", () => {
    expect(readPasted("N°\tDate\tCapital\tIntérêts\tFrais\n1\t28/02/2026\t100 000\t12,000\t500\n2;31/03/2026;1.250.000,50;0;\n")).toEqual([
      { due_on: "2026-02-28", principal: "100000", interest: "12000", fees: "500" },
      { due_on: "2026-03-31", principal: "1250000.5", interest: "0", fees: "" },
    ]);
  });

  it("leaves out a line without a real date", () => {
    expect(readPasted("Total\t\t1 000\n31/02/2026\t5\t5\t5")).toEqual([]);
  });
});

it("someone taken off the list is taken off the reminders meant for them", () => {
  const rows = [{ timing: "BEFORE" as const, days_before: "7", remind_on: "", note: "", user_ids: [ID(3), ID(4)] }];
  expect(withoutLeavers(rows, [ID(4)])[0].user_ids).toEqual([ID(4)]);
});

it("a stored loan comes back into the form as it was sent", () => {
  const sent = toInput(draft({ purpose: "Trucks" })) as Record<string, unknown>;
  const stored = {
    ...sent, principal: "1200000.00", interest_rate: "12.0000", fees: [], schedule: [{ due_on: "2026-02-28", principal: 1, interest: 1, fees: 0 }],
    schedule_source: "OURS", files: [], people: [{ user_id: ID(3) }], reminders: (sent.remind as { reminders: unknown[] }).reminders,
  } as unknown as api.LoanDetail;
  expect(toInput(draftOf(stored))).toEqual(sent);
});
