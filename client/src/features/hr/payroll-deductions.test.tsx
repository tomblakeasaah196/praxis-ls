/**
 * Deductions has two doors (3 Dec 2026). "Record an Advance" is the short form:
 * employee, kind, amount, months and the first month. "Record a Deduction"
 * keeps the reason, the legal basis and the scan. The employee is found with
 * the search picker, never a dropdown of the whole roster.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { choose, optionsOf } from "@/test/choose";
import { recordingClientMock } from "@/test/recording-client";
import { showAs } from "@/test/record-page";
import { rowOffers } from "@/test/register-row";
import { renderScreen } from "@/test/screen-harness";
import type { SalaryAdvance } from "@/lib/hr-api";
import { DeductionsTab, RecordDeductionForm } from "./payroll-deductions";

vi.mock("@/lib/api-client", async () => recordingClientMock());
const { createAdvance, updateAdvance } = vi.hoisted(() => ({ createAdvance: vi.fn(), updateAdvance: vi.fn() }));
vi.mock("@/lib/hr-api", async (orig) => ({
  ...(await orig<typeof import("@/lib/hr-api")>()),
  createAdvance,
  updateAdvance,
}));

const ROSTER = [
  { employee_id: "e1", full_name: "Awa Nde", staff_no: "SLS-014", entity_id: "ent-1" },
  { employee_id: "e2", full_name: "Paul Eko", staff_no: "SLS-022", entity_id: "ent-1" },
];

beforeEach(() => {
  createAdvance.mockReset();
  createAdvance.mockResolvedValue({ salary_advance_id: "adv-1" });
  updateAdvance.mockReset();
  updateAdvance.mockResolvedValue({});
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
    expect(optionsOf(kindSelect())).toEqual(["Salary Advance", "Staff Loan", "Acompte"]);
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
    choose(kindSelect(), "ACOMPTE");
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
    expect(optionsOf(kindSelect())).toEqual(["Damage Recovery", "Overpayment", "Court Attachment", "Other"]);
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

const LOAN = {
  salary_advance_id: "adv-1", employee_id: "e1", employee_name: "Awa Nde", kind: "LOAN", amount: 600000, outstanding: 400000, recovered: 200000,
  instalments: 6, instalment_amount: 100000, first_period_code: "2027-01", status: "ACTIVE", legal_basis: "ASSIGNMENT", legal_ref: "ACC-14",
  payment_state: "PAID", paid_out: 600000, evidence_document_id: "doc-1",
} as unknown as SalaryAdvance;

const list = (over: Partial<SalaryAdvance>, held: string[]) =>
  showAs(
    { actions: { "MOD-17": held } as never },
    "/hr/payroll",
    {
      "/payroll/advances": [{ ...LOAN, ...over }],
      "/payroll/advances/summary": { outstanding: 400000, monthly: 100000, on_hold: 0, not_paid_out: 0, unbacked: 0 },
      "/payroll/advance-requests": [],
    },
    { "/hr/payroll": <DeductionsTab creating={null} onCreatingChange={() => {}} /> },
  );
/** Opens the deduction from its row, and reads what its window offers. */
async function openWindow() {
  await userEvent.click((await rowOffers("Awa Nde")).open);
  return within(await screen.findByRole("dialog", { name: "Staff Loan" }));
}
const dots = async (window: Awaited<ReturnType<typeof openWindow>>) => {
  await userEvent.click(window.getByRole("button", { name: "Deduction actions" }));
  return (await screen.findAllByRole("menuitem")).map((i) => i.textContent);
};

describe("the list of deductions (APP-51)", () => {
  it("carries no button on a row: the row opens the deduction", async () => {
    list({}, ["approve"]);
    expect((await rowOffers("Awa Nde")).buttons).toEqual([]);
    expect(await dots(await openWindow())).toEqual(["Pause", "Cancel Deduction"]);
  });

  it.each([
    [{ status: "ACTIVE", payment_state: "NOT_PAID" }, ["Pause", "Mark as Paid Out", "Cancel Deduction"], true],
    [{ status: "SUSPENDED", payment_state: "NOT_PAID" }, ["Resume", "Mark as Paid Out", "Cancel Deduction"], false],
    [{ status: "ACTIVE", kind: "LOAN", payment_state: "REQUESTED" }, ["Pause", "Cancel Deduction"], false],
  ])("%j: what its three dots hold, and whether the payment can be asked for", async (over, held, request) => {
    list(over as never, ["approve"]);
    const window = await openWindow();
    expect(window.queryAllByRole("button", { name: "Request Payment" })).toHaveLength(request ? 1 : 0);
    expect(await dots(window)).toEqual(held);
  });

  it("shows a reader the same facts, and nothing to press", async () => {
    list({}, []);
    const window = await openWindow();
    expect(window.getByText("Voluntary Assignment")).toBeInTheDocument();
    expect(window.getByText("ACC-14")).toBeInTheDocument();
    expect(window.getByRole("button", { name: "Open the Document" })).toBeInTheDocument();
    for (const name of ["Deduction actions", "Save", "Request Payment"]) expect(window.queryByRole("button", { name })).toBeNull();
  });

  it("a cancelled one says why, and is not changed any more", async () => {
    list({ status: "WRITTEN_OFF", cancel_reason: "Recorded twice" } as never, ["approve"]);
    const window = await openWindow();
    expect(window.getByText("Recorded twice")).toBeInTheDocument();
    expect(window.queryByRole("button", { name: "Deduction actions" })).toBeNull();
    expect(window.queryByRole("button", { name: "Save" })).toBeNull();
  });

  it("asks before it pauses, and sends nothing when the answer is no", async () => {
    list({}, ["approve"]);
    const window = await openWindow();
    await dots(window);
    await userEvent.click(screen.getByRole("menuitem", { name: "Pause" }));
    const ask = within(await screen.findByRole("dialog", { name: "Pause this deduction for Awa Nde?" }));
    expect(updateAdvance).not.toHaveBeenCalled();
    await userEvent.click(ask.getByRole("button", { name: "Pause" }));
    await waitFor(() => expect(updateAdvance).toHaveBeenCalledWith("adv-1", { status: "SUSPENDED" }));
  });
});
