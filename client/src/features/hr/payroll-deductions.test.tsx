/**
 * Deductions has two doors (3 Dec 2026). "Record an Advance" is the short form:
 * employee, kind, amount, months and the first month. "Record a Deduction"
 * keeps the reason, the legal basis and the scan. The employee is found with
 * the search picker, never a dropdown of the whole roster.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { apiClientMock, renderScreen } from "@/test/screen-harness";
import { RecordDeductionForm } from "./payroll-deductions";

vi.mock("@/lib/api-client", async () => apiClientMock());
const createAdvance = vi.hoisted(() => vi.fn());
vi.mock("@/lib/hr-api", async (orig) => ({
  ...(await orig<typeof import("@/lib/hr-api")>()),
  createAdvance,
}));

const ROSTER = [
  { employee_id: "e1", full_name: "Awa Nde", staff_no: "SLS-014", entity_id: "ent-1" },
  { employee_id: "e2", full_name: "Paul Eko", staff_no: "SLS-022", entity_id: "ent-1" },
];

beforeEach(() => {
  createAdvance.mockReset();
  createAdvance.mockResolvedValue({ salary_advance_id: "adv-1" });
});

function open(mode: "advance" | "deduction") {
  const onSaved = vi.fn();
  const onClose = vi.fn();
  renderScreen(<RecordDeductionForm mode={mode} onSaved={onSaved} onClose={onClose} />, {
    routes: { "/employees": ROSTER },
  });
  return { user: userEvent.setup(), onSaved, onClose };
}

const kindSelect = () => screen.getByRole("combobox", { name: /^Kind/ });
const employeeSearch = () => screen.getByRole("combobox", { name: "Employee" });

async function pick(user: ReturnType<typeof userEvent.setup>, name: RegExp) {
  await user.click(employeeSearch());
  await user.click(await screen.findByRole("option", { name }));
}

describe("Record an Advance", () => {
  it("asks only for the employee, the kind, the amount and the schedule", async () => {
    open("advance");
    expect(screen.getByRole("heading", { name: "Record an Advance" })).toBeInTheDocument();
    expect(screen.queryByText("Reason")).not.toBeInTheDocument();
    expect(screen.queryByText("Legal Basis")).not.toBeInTheDocument();
    expect(screen.queryByText("Evidence")).not.toBeInTheDocument();
    expect(screen.queryByText("No signed instrument on file")).not.toBeInTheDocument();
    const kinds = Array.from(kindSelect().querySelectorAll("option")).map((o) => o.textContent);
    expect(kinds).toEqual(["Salary Advance", "Staff Loan", "Acompte"]);
  });

  it("finds the employee by search and records the schedule", async () => {
    const { user, onSaved, onClose } = open("advance");
    const record = screen.getByRole("button", { name: "Record Advance" });
    expect(record).toBeDisabled();

    await pick(user, /Paul Eko/);
    expect(screen.getByText("Paul Eko")).toBeInTheDocument();
    expect(screen.getByText("SLS-022")).toBeInTheDocument();

    await user.type(screen.getByLabelText(/Amount/), "150000");
    const months = screen.getByLabelText("Over How Many Months");
    await user.clear(months);
    await user.type(months, "3");
    expect(screen.getByText(/3 × /)).toBeInTheDocument();
    await user.click(record);

    expect(createAdvance).toHaveBeenCalledTimes(1);
    const body = createAdvance.mock.calls[0][0];
    expect(body).toMatchObject({
      employee_id: "e2",
      entity_id: "ent-1",
      kind: "ADVANCE",
      amount: 150000,
      instalments: 3,
    });
    expect(body).not.toHaveProperty("legal_basis");
    expect(body).not.toHaveProperty("reason");
    expect(onSaved).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it("takes an acompte back in one payslip", async () => {
    const { user } = open("advance");
    await pick(user, /Awa Nde/);
    await user.selectOptions(kindSelect(), "ACOMPTE");
    expect(screen.queryByLabelText("Over How Many Months")).not.toBeInTheDocument();
    await user.type(screen.getByLabelText(/Amount/), "50000");
    await user.click(screen.getByRole("button", { name: "Record Advance" }));
    expect(createAdvance.mock.calls[0][0]).toMatchObject({ kind: "ACOMPTE", instalments: 1 });
  });

  it("lets the person be changed after picking", async () => {
    const { user } = open("advance");
    await pick(user, /Awa Nde/);
    await user.click(screen.getByRole("button", { name: "Change" }));
    expect(employeeSearch()).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Record Advance" })).toBeDisabled();
  });
});

describe("Record a Deduction", () => {
  it("keeps the reason, the legal basis and the scan, for the recovery kinds only", async () => {
    open("deduction");
    expect(screen.getByRole("heading", { name: "Record a Deduction" })).toBeInTheDocument();
    expect(screen.getByText("Reason")).toBeInTheDocument();
    expect(screen.getByText("Legal Basis")).toBeInTheDocument();
    expect(screen.getByText("Evidence")).toBeInTheDocument();
    const kinds = Array.from(kindSelect().querySelectorAll("option")).map((o) => o.textContent);
    expect(kinds).toEqual(["Damage Recovery", "Overpayment", "Court Attachment", "Other"]);
  });

  it("will not record a damage recovery without saying what happened", async () => {
    const { user } = open("deduction");
    await pick(user, /Awa Nde/);
    await user.type(screen.getByLabelText(/Amount/), "40000");
    const record = screen.getByRole("button", { name: "Record Deduction" });
    expect(record).toBeDisabled();
    await user.type(screen.getByRole("textbox", { name: /^Reason/ }), "Broke the office printer");
    expect(record).toBeEnabled();
    await user.click(record);
    expect(createAdvance.mock.calls[0][0]).toMatchObject({
      employee_id: "e1",
      kind: "DAMAGE",
      reason: "Broke the office printer",
      legal_basis: "NONE",
    });
  });
});
