/** What changed on a line, as the approver reads it (CST-39). */
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { ChangedLines } from "./costing-changes";

const figures = { label: "Haulage", family: null, qty: 1, unit_cost: 350000, amount: 350000, supplier_vat: 0, is_disbursement: false };
const line = (was: object, is: object, amount: number) => ({
  key: "k", label: "Haulage", qty: 1, unit_cost: 350000, is_disbursement: false, amount, was_amount: 350000, delta: amount - 350000,
  was: { ...figures, ...was }, is: { ...figures, ...is },
});
const show = (l: ReturnType<typeof line>) => render(<ChangedLines a={{ added: [], removed: [], changed: [l] }} currency="XAF" />);

describe("a line that changed", () => {
  it("says the quantity it had, so nobody takes it for a higher price", () => {
    show(line({}, { qty: 2, amount: 700000 }, 700000));
    expect(screen.getByRole("listitem")).toHaveTextContent(/350,000 XAF → 700,000 XAF.*Quantity was 1/);
    expect(screen.queryByText(/Unit cost was/)).not.toBeInTheDocument();
  });

  it("does not repeat in words a price the two amounts say already", () => {
    show(line({}, { unit_cost: 400000, amount: 400000 }, 400000));
    expect(screen.getByRole("listitem")).toHaveTextContent(/350,000 XAF → 400,000 XAF/);
    expect(screen.queryByText(/was/)).not.toBeInTheDocument();
  });
});
