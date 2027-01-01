/**
 * EDIT EMPLOYEE — the caret stays in the field you are typing in.
 *
 * WHAT THIS PINS, AND WHY IT IS WORTH A FILE
 *
 * The form was unusable and the cause was one line of nesting. `Section` — the
 * bordered fieldset that wraps all five groups of the form — was declared
 * INSIDE EditEmployeeForm's render body. A component declared there is a new
 * function object on every render, React reconciles by element type, and a
 * changed type is an unmount-and-remount rather than an update. So every
 * keystroke tore down the whole fieldset, destroyed the live <input> the caret
 * was in, and built a fresh one: you typed one character and focus was gone.
 *
 * Nothing else in the tree could have caught it. It is not a lint error (the
 * client has no eslint-plugin-react), it is not a type error, and it is not
 * visible in a render-once test — a screen that mounts, asserts its fields are
 * present and never types is green on a form nobody can fill in. It takes a
 * SECOND keystroke to see, because the first one still lands.
 *
 * Hence the assertions below: the DOM node survives typing (that is the defect,
 * stated exactly), and a whole word arrives (that is what the user reported).
 * Both fail on the old code; the second is the one whose failure message reads
 * like the bug report.
 */
import * as React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { choose } from "@/test/choose";
import { useLocation } from "react-router-dom";

import {
  apiClientMock,
  authContextMock,
  many,
  registerOf,
  renderScreen,
} from "@/test/screen-harness";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

const updateEmployee = vi.fn();
const employeeDocuments = vi.fn();
const addEmployeeDocument = vi.fn();
const updateEmployeeDocument = vi.fn();
const employeePapers = vi.fn();
const addEmployeeAllowance = vi.fn(async (..._a: unknown[]): Promise<unknown> => ({}));
const employeeAccount = vi.fn(async (..._a: unknown[]): Promise<unknown> => null);
const samePerson = vi.fn(async (..._a: unknown[]): Promise<unknown[]> => []);

vi.mock("@/lib/hr-api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/hr-api")>("@/lib/hr-api");
  return {
    ...actual,
    updateEmployee: (...a: unknown[]) => updateEmployee(...a),
    employeeDocuments: (...a: unknown[]) => employeeDocuments(...a),
    addEmployeeDocument: (...a: unknown[]) => addEmployeeDocument(...a),
    updateEmployeeDocument: (...a: unknown[]) => updateEmployeeDocument(...a),
    employeeReadinessRequirements: async () => REQUIREMENTS,
    addEmployeeAllowance: (...a: unknown[]) => addEmployeeAllowance(...a),
    employeePapers: (...a: unknown[]) => employeePapers(...a),
    employeeReadiness: async () => null,
    employeeAccount: (...a: unknown[]) => employeeAccount(...a),
    samePerson: (...a: unknown[]) => samePerson(...a),
  };
});

import * as api from "@/lib/hr-api";
import { tokenStore } from "@/lib/token-store";
import { EditEmployeeForm, EmployeeDetail, LiveCopyNotice, ProfilePanel } from "./employee-360";

/**
 * The server's requirement list, as `GET /employees/readiness-requirements`
 * serves it. `when` and `needs` are the licence rule, and they live on the
 * SERVED list rather than in this bundle so the form and the generator cannot
 * disagree about what a licence is.
 */
const REQUIREMENTS = {
  fields: [
    { key: "full_name", label: "Full Name", group: "identity", severity: "required" },
  ],
  documents: [
    { code: "EMP_ID_CARD", label: "ID card / passport", severity: "required" },
    {
      code: "EMP_DRIVING_LICENCE",
      label: "Driving licence (number, issue and expiry dates)",
      severity: "required",
      when: "is_driver",
      needs: ["document_number", "issued_on", "expires_on"],
    },
  ],
};

/** The minimum a saved record needs — `draftFrom` defaults every other column. */
const EMPLOYEE = {
  employee_id: "emp-1",
  full_name: "Elisha Godwin",
  status: "ACTIVE",
} as api.Employee;

function openForm(employee: api.Employee = EMPLOYEE) {
  return renderScreen(
    <EditEmployeeForm
      employee={employee}
      onClose={() => {}}
      onSaved={() => {}}
    />,
    { routes: { "/entities": [], "/employees": [] } },
  );
}

describe("Edit employee — typing", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    employeeDocuments.mockResolvedValue([]);
    updateEmployee.mockResolvedValue(EMPLOYEE);
  });

  it("keeps the caret in the field after a keystroke", async () => {
    const user = userEvent.setup();
    openForm();

    const input = await screen.findByRole("textbox", { name: /Full Name/ });
    await user.click(input);
    expect(document.activeElement).toBe(input);

    await user.keyboard("s");

    // The defect, stated as precisely as it can be: with `Section` nested this
    // is a DIFFERENT element, and the one the caret was in has been thrown
    // away. Note it is ANY re-render that does it, not only a keystroke — with
    // the bug in place even the mount-time `/entities` response was enough, and
    // Radix's focus trap then parked the caret on the dialog's close button.
    // With Section at module scope no re-render can move it at all, which is
    // why every assertion here is deterministic rather than a race.
    expect(document.body.contains(input)).toBe(true);
    expect(document.activeElement).toBe(input);
  });

  it("accepts a whole word, not just its first letter", async () => {
    const user = userEvent.setup();
    openForm();

    const input = await screen.findByRole("textbox", { name: /Full Name/ });
    await user.clear(input);
    await user.type(input, "Elisha Godwin");

    // On the old code this stopped at "E": every character after the first was
    // typed into <body>, because the input it was aimed at no longer existed.
    expect(screen.getByRole("textbox", { name: /Full Name/ })).toHaveValue(
      "Elisha Godwin",
    );
  });

  it("holds focus in a field in a different section", async () => {
    const user = userEvent.setup();
    openForm();

    // "Place of birth" lives in Identity, "Place of work" in The engagement —
    // a second section, so this pins the remount rather than one lucky field.
    const input = await screen.findByRole("textbox", { name: /Place of Work/ });
    await user.click(input);
    await user.type(input, "Douala");

    expect(document.activeElement).toBe(input);
    expect(input).toHaveValue("Douala");
  });
});

/**
 * THE DRIVING LICENCE — "This person drives" is an assignment, not a note.
 *
 * Ticking it puts somebody in the fleet dispatch pool, and the next thing that
 * happens to a person in that pool is a vehicle being dispatched to them. So
 * the box cannot be ticked without the licence: its number and the window it is
 * valid for. The API refuses the same thing with DRIVER_LICENCE_REQUIRED; these
 * pin that the form refuses it FIRST, with the fields on screen, rather than
 * letting the operator discover it after a round trip.
 *
 * What is NOT required is the scan. That is 12764's rule — a scan is a
 * verification gate, not a creation gate — and the last test here is the one
 * that stops somebody "tidying up" by making the upload mandatory too.
 */
describe("Edit employee — the driving licence", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    employeeDocuments.mockResolvedValue([]);
    updateEmployee.mockResolvedValue(EMPLOYEE);
    addEmployeeDocument.mockResolvedValue({ document_id: "doc-1" });
    updateEmployeeDocument.mockResolvedValue({ document_id: "doc-1" });
  });

  const drives = () => screen.getByRole("checkbox", { name: /This person drives/ });
  const save = () => screen.getByRole("button", { name: /Save Changes/ });

  it("stays out of the way until the box is ticked", async () => {
    openForm();
    await screen.findByRole("textbox", { name: /Full Name/ });

    expect(screen.queryByRole("textbox", { name: /Licence Number/ })).toBeNull();
    expect(save()).toBeEnabled();
  });

  it("blocks the save and names what is still needed", async () => {
    const user = userEvent.setup();
    openForm();
    await screen.findByRole("textbox", { name: /Full Name/ });

    await user.click(drives());

    expect(await screen.findByRole("textbox", { name: /Licence Number/ })).toBeInTheDocument();
    expect(save()).toBeDisabled();
    // A disabled button with no sentence beside it is a dead end.
    const callout = screen.getByText(/Still needed:/);
    expect(callout.textContent).toMatch(/licence number/);
    expect(callout.textContent).toMatch(/valid from/);
    expect(callout.textContent).toMatch(/valid until/);
  });

  it("writes the licence BEFORE the flag, so a failure cannot strand a driver", async () => {
    const user = userEvent.setup();
    const order: string[] = [];
    addEmployeeDocument.mockImplementation(async () => {
      order.push("document");
      return { document_id: "doc-1" };
    });
    updateEmployee.mockImplementation(async () => {
      order.push("employee");
      return EMPLOYEE;
    });

    openForm();
    await screen.findByRole("textbox", { name: /Full Name/ });
    await user.click(drives());

    await user.type(
      await screen.findByRole("textbox", { name: /Licence Number/ }),
      "CM-000-123",
    );
    // `DateField` is day-first and masks as you type: eight digits, not an ISO
    // string. It stores the ISO date the API wants — see date-field.tsx.
    await user.type(screen.getByRole("textbox", { name: /Valid From/ }), "14052021");
    await user.type(screen.getByRole("textbox", { name: /Valid Until/ }), "14052031");

    expect(save()).toBeEnabled();
    await user.click(save());

    await waitFor(() => expect(updateEmployee).toHaveBeenCalled());
    // Licence first. The other order leaves a driver in the dispatch pool with
    // no licence when the second call fails — the exact state being prevented.
    expect(order).toEqual(["document", "employee"]);
    expect(addEmployeeDocument.mock.calls[0][1]).toMatchObject({
      document_type_code: "EMP_DRIVING_LICENCE",
      document_number: "CM-000-123",
      issued_on: "2021-05-14",
      expires_on: "2031-05-14",
    });
    expect(updateEmployee.mock.calls[0][1]).toMatchObject({ is_driver: true });
  });

  it("amends the licence already on file rather than opening a second row", async () => {
    const user = userEvent.setup();
    employeeDocuments.mockResolvedValue([
      {
        document_id: "doc-existing",
        document_type_code: "EMP_DRIVING_LICENCE",
        document_number: "CM-OLD-1",
        issued_on: "2016-01-04",
        expires_on: "2026-01-04",
        has_file: true,
      },
    ]);

    openForm({ ...EMPLOYEE, is_driver: true } as api.Employee);

    // Seeded from the row on file, so a renewal is an edit and not a re-type.
    const number = await screen.findByRole("textbox", { name: /Licence Number/ });
    await waitFor(() => expect(number).toHaveValue("CM-OLD-1"));
    expect(save()).toBeEnabled();

    await user.clear(number);
    await user.type(number, "CM-NEW-9");
    await user.click(save());

    await waitFor(() => expect(updateEmployeeDocument).toHaveBeenCalled());
    expect(addEmployeeDocument).not.toHaveBeenCalled();
    expect(updateEmployeeDocument.mock.calls[0][1]).toBe("doc-existing");
    expect(updateEmployeeDocument.mock.calls[0][2]).toMatchObject({
      document_number: "CM-NEW-9",
    });
  });

  it("does not require the scan — a licence recorded from paper saves", async () => {
    const user = userEvent.setup();
    openForm();
    await screen.findByRole("textbox", { name: /Full Name/ });
    await user.click(drives());

    await user.type(
      await screen.findByRole("textbox", { name: /Licence Number/ }),
      "CM-000-123",
    );
    // `DateField` is day-first and masks as you type: eight digits, not an ISO
    // string. It stores the ISO date the API wants — see date-field.tsx.
    await user.type(screen.getByRole("textbox", { name: /Valid From/ }), "14052021");
    await user.type(screen.getByRole("textbox", { name: /Valid Until/ }), "14052031");

    // No file picked, and that is the point: 12764's rule is that a scan is a
    // verification gate, not a creation gate.
    expect(save()).toBeEnabled();
    await user.click(save());
    await waitFor(() => expect(updateEmployee).toHaveBeenCalled());
    expect(addEmployeeDocument.mock.calls[0][1].file_data_url).toBeNull();
  });
});

/**
 * A REAL PERSON IN TEST (migration 14250). Live employees are copied into the
 * sandbox; an edit made to the copy stands until the next live change, which
 * replaces it. The notice is how the person editing learns that before their
 * change quietly disappears.
 */
describe("Employee 360 — a live person seen in Test", () => {
  const COPY = { ...EMPLOYEE, copied_from_live_at: "2026-09-29T08:00:00Z" } as api.Employee;

  beforeEach(() => tokenStore.setEnv("live"));

  it("tells you in Test that this is a real employee and that Live replaces edits", async () => {
    tokenStore.setEnv("sandbox");
    renderScreen(<LiveCopyNotice employee={COPY} />);
    expect(await screen.findByText("A real employee, copied from Live")).toBeInTheDocument();
    expect(screen.getByText(/next change to this person in Live replaces this copy/)).toBeInTheDocument();
  });

  it("says nothing about a person created in Test", () => {
    tokenStore.setEnv("sandbox");
    renderScreen(<LiveCopyNotice employee={EMPLOYEE} />);
    expect(screen.queryByText("A real employee, copied from Live")).not.toBeInTheDocument();
  });

  it("says nothing in Live", () => {
    renderScreen(<LiveCopyNotice employee={COPY} />);
    expect(screen.queryByText("A real employee, copied from Live")).not.toBeInTheDocument();
  });
});

/* ── I-05: payout details on the profile ───────────────────────────────────
 *
 * The CEO demo (3 Dec 2026): mobile money imported with the employees was
 * saved but shown nowhere. The import writes the wallet into `bank_block`
 * beside the account, and the profile only printed "Paid by". */
describe("Employee 360: where the pay goes", () => {
  /** The value printed beside a label in the profile's definition list. */
  const fact = (label: string) => screen.getByText(label).nextElementSibling?.textContent;

  it("shows the imported mobile money wallet", () => {
    renderScreen(
      <ProfilePanel
        e={{
          ...EMPLOYEE,
          payment_method: "MOBILE_MONEY",
          bank_block: {
            mobile_money_operator: "ORANGE",
            mobile_money_number: "+237 690 12 34 56",
            mobile_money_name: "Elisha Godwin",
          },
        }}
      />,
    );
    expect(screen.getByRole("heading", { name: "Salary Payment" })).toBeInTheDocument();
    expect(fact("Paid By")).toBe("Mobile money");
    expect(fact("Mobile Money Operator")).toBe("Orange");
    expect(fact("Mobile Money Number")).toBe("+237 690 12 34 56");
    expect(fact("Mobile Money Holder")).toBe("Elisha Godwin");
    // Nothing about a bank account they do not have.
    expect(screen.queryByText("Account Number")).not.toBeInTheDocument();
  });

  it("shows the bank account, with the holder the import names", () => {
    renderScreen(
      <ProfilePanel
        e={{
          ...EMPLOYEE,
          payment_method: "BANK_TRANSFER",
          bank_block: {
            bank_name: "Afriland First Bank",
            account_name: "E. Godwin",
            account_number: "10005 00001 01234567890 12",
          },
        }}
      />,
    );
    expect(fact("Bank")).toBe("Afriland First Bank");
    expect(fact("Account Holder")).toBe("E. Godwin");
    expect(fact("Account Number")).toBe("10005 00001 01234567890 12");
    // A blank on the method's own block keeps its label and prints nothing (UX-01).
    expect(fact("IBAN")).toBe("");
    expect(screen.queryByText("Mobile Money Number")).not.toBeInTheDocument();
  });

  it("shows none of the details to a role the salary mask hides them from", () => {
    renderScreen(
      <ProfilePanel e={{ ...EMPLOYEE, payment_method: "MOBILE_MONEY", bank_block: null }} />,
    );
    expect(fact("Paid By")).toBe("Mobile money");
    expect(screen.queryByText("Mobile Money Number")).not.toBeInTheDocument();
    expect(screen.queryByText("Account Number")).not.toBeInTheDocument();
  });
});

describe("Edit employee: mobile money payout", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    employeeDocuments.mockResolvedValue([]);
    updateEmployee.mockResolvedValue(EMPLOYEE);
  });

  it("offers the three inputs for a mobile money employee and saves an edit with the right keys", async () => {
    const user = userEvent.setup();
    openForm({
      ...EMPLOYEE,
      payment_method: "MOBILE_MONEY",
      bank_block: { mobile_money_operator: "Orange", mobile_money_number: "+237 699 00 00 00" },
    } as api.Employee);

    const number = await screen.findByRole("textbox", { name: /Mobile Money Number/ });
    expect(number).toHaveValue("+237 699 00 00 00");
    expect(screen.getByRole("textbox", { name: /Mobile Money Operator/ })).toHaveValue("Orange");

    await user.type(screen.getByRole("textbox", { name: /Mobile Money Holder/ }), "Elisha Godwin");
    await user.click(screen.getByRole("button", { name: /Save Changes/ }));

    await waitFor(() => expect(updateEmployee).toHaveBeenCalled());
    expect(updateEmployee.mock.calls[0][1].bank_block).toEqual({
      mobile_money_operator: "Orange",
      mobile_money_number: "+237 699 00 00 00",
      mobile_money_name: "Elisha Godwin",
    });
  });

  it("stays out of the way for a bank employee with no wallet", async () => {
    openForm({ ...EMPLOYEE, payment_method: "BANK_TRANSFER", bank_block: { bank_name: "B" } } as api.Employee);
    await screen.findByRole("textbox", { name: /Full Name/ });
    expect(screen.queryByRole("textbox", { name: /Mobile Money Number/ })).toBeNull();
  });

  it("still shows a wallet held by someone paid by bank, so it can be edited", async () => {
    openForm({
      ...EMPLOYEE,
      payment_method: "BANK_TRANSFER",
      bank_block: { mobile_money_number: "+237 677 00 00 00" },
    } as api.Employee);
    expect(await screen.findByRole("textbox", { name: /Mobile Money Number/ })).toHaveValue(
      "+237 677 00 00 00",
    );
  });

  it("draws the inputs when the method is switched to mobile money", async () => {
    openForm({ ...EMPLOYEE, payment_method: "BANK_TRANSFER" } as api.Employee);
    await screen.findByRole("textbox", { name: /Full Name/ });
    expect(screen.queryByRole("textbox", { name: /Mobile Money Number/ })).toBeNull();

    choose(screen.getByRole("combobox", { name: /Paid By/ }), "MOBILE_MONEY");
    expect(await screen.findByRole("textbox", { name: /Mobile Money Number/ })).toBeInTheDocument();
  });

  it("sends no bank block for a role the salary mask hides it from", async () => {
    const user = userEvent.setup();
    openForm({ ...EMPLOYEE, payment_method: "MOBILE_MONEY", bank_block: null } as unknown as api.Employee);
    await screen.findByRole("textbox", { name: /Mobile Money Number/ });
    await user.click(screen.getByRole("button", { name: /Save Changes/ }));
    await waitFor(() => expect(updateEmployee).toHaveBeenCalled());
    expect(updateEmployee.mock.calls[0][1].bank_block).toBeUndefined();
  });
});

/* EMP-13 (found on LIVE, 17/12/2026): on one person's Documents tab, picking
 * another person left their Documents empty until the tab was left and
 * reopened. The list follows the person, not the tab. */
describe("Employee 360: Documents follows the person picked", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    employeePapers.mockResolvedValue({ state: null, items: [], to_check: [], requests: [], email: null, link_expires_at: null });
    employeeDocuments.mockImplementation(async (id: string) => [
      {
        document_id: `doc-${id}`,
        employee_id: id,
        document_type_code: "EMP_CV",
        document_type_name: id === "emp-1" ? "CV of the first" : "CV of the second",
        has_file: false,
      },
    ]);
  });

  it("shows the second person's documents without leaving the tab", async () => {
    const SECOND = { employee_id: "emp-2", full_name: "Ada Second", status: "ACTIVE" } as api.Employee;
    function Roster() {
      const [who, setWho] = React.useState<api.Employee>(EMPLOYEE);
      return (
        <>
          <button type="button" onClick={() => setWho(SECOND)}>
            Pick Second
          </button>
          <EmployeeDetail employee={who} onChanged={() => {}} />
        </>
      );
    }
    renderScreen(<Roster />, { path: "/?tab=Documents" });
    expect(await screen.findByText("CV of the first")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Pick Second" }));
    expect(await screen.findByText("CV of the second")).toBeInTheDocument();
    expect(screen.queryByText("CV of the first")).toBeNull();
    expect(employeeDocuments).toHaveBeenCalledWith("emp-2");
  });

  it("shows every leave they ever asked for, fifty at a time, and counts them honestly (30/12/2026)", async () => {
    const user = userEvent.setup();
    const asked: string[] = [];
    renderScreen(<EmployeeDetail employee={EMPLOYEE} onChanged={() => {}} />, {
      path: "/?tab=Leave",
      routes: {
        "/leave": registerOf(many(56, (n) => ({ leave_request_id: `l-${n}`, employee_id: "emp-1", leave_type_name: `Type ${n}`, status: "APPROVED" })), asked),
        "/attendance": registerOf(many(300, (n) => ({ attendance_id: `a-${n}`, employee_id: "emp-1" }))),
      },
    });
    expect(await screen.findByText("Type 050")).toBeInTheDocument();
    expect(screen.queryByText("Type 051")).toBeNull();
    expect(screen.getByRole("button", { name: /^Leave\s*50\+$/ })).toBeInTheDocument();
    // It said "50" for everybody who had worked more than fifty days.
    expect(screen.getByRole("button", { name: /^Attendance\s*50\+$/ })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Load More" }));
    expect(await screen.findByText("Type 056")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Leave\s*56$/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Load More" })).toBeNull();
    expect(asked.filter((a) => a.startsWith("/leave?"))).toEqual(["/leave?employee_id=emp-1&limit=51", "/leave?employee_id=emp-1&limit=51&offset=50"]);
  });

  it("corrects a filed document's number and dates from Edit, through the update call", async () => {
    updateEmployeeDocument.mockResolvedValue({});
    employeeDocuments.mockImplementation(async (id: string) => [
      {
        document_id: `doc-${id}`,
        employee_id: id,
        document_type_code: "EMP_ID_CARD",
        document_type_name: "ID card",
        document_number: "1234",
        issued_on: "2020-01-15",
        expires_on: "2030-01-14",
        has_file: false,
      },
    ]);
    const user = userEvent.setup();
    renderScreen(<EmployeeDetail employee={EMPLOYEE} onChanged={() => {}} />, { path: "/?tab=Documents" });
    await user.click(await screen.findByRole("button", { name: "Edit ID card" }));
    const box = await screen.findByRole("textbox", { name: "Number" });
    expect(box).toHaveValue("1234");
    // A new scan is a new document: Edit offers no upload.
    expect(screen.queryByRole("button", { name: /Choose a file/ })).toBeNull();
    await user.clear(box);
    await user.type(box, "1243");
    await user.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(updateEmployeeDocument).toHaveBeenCalled());
    expect(updateEmployeeDocument).toHaveBeenCalledWith("emp-1", "doc-emp-1", {
      document_number: "1243",
      issued_on: "2020-01-15",
      expires_on: "2030-01-14",
    });
  });

  it("leaves a cell empty, not a dash, when a document has no number or dates", async () => {
    renderScreen(<EmployeeDetail employee={EMPLOYEE} onChanged={() => {}} />, { path: "/?tab=Documents" });
    const row = (await screen.findByText("CV of the first")).closest("tr")!;
    expect(row.textContent).not.toMatch(/\u2014/);
  });
});

/* ── Empower QA, 22/12/2026 ────────────────────────────────────────────────── */
describe("Edit employee: what the form shows and says", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    employeeDocuments.mockResolvedValue([]);
    updateEmployee.mockResolvedValue(EMPLOYEE);
    samePerson.mockResolvedValue([]);
  });

  it("keeps Save outside the part that scrolls, and it still saves the form (PEO-44)", async () => {
    const user = userEvent.setup();
    openForm({ ...EMPLOYEE, base_salary: "300000.00" } as api.Employee);
    const salary = await screen.findByRole("textbox", { name: /Base Salary/ });
    // Grouped while it is read, plain while it is typed.
    expect(salary).toHaveValue("300,000");
    await user.click(salary);
    expect(salary).toHaveValue("300000");
    await user.clear(salary);
    await user.type(salary, "350 000");
    const save = screen.getByRole("button", { name: /Save Changes/ });
    expect(save.closest("form")).toBeNull();
    expect(save.closest("footer")).not.toBeNull();
    await user.click(save);
    await waitFor(() => expect(updateEmployee).toHaveBeenCalled());
    expect(updateEmployee.mock.calls[0][1].base_salary).toBe(350000);
  });

  it("shows the new base salary on the Pay tab at once (PPL-03)", async () => {
    const user = userEvent.setup();
    let base = 300000;
    updateEmployee.mockImplementation(async (_id: string, body: { base_salary: number }) => {
      base = body.base_salary;
      return { ...EMPLOYEE, base_salary: String(base) };
    });
    renderScreen(<EmployeeDetail employee={{ ...EMPLOYEE, base_salary: "300000.00" } as api.Employee} onChanged={() => {}} />, {
      path: "/?tab=Pay",
      routes: { "/employees/emp-1/pay": () => ({ base_salary: base, currency: "XAF", lines: [], monthly_gross: base }) },
    });
    await waitFor(() => expect(screen.getAllByText(/300,000/).length).toBeGreaterThan(1));
    await user.click(screen.getByRole("button", { name: "Edit" }));
    const salary = await screen.findByRole("textbox", { name: /Base Salary/ });
    await user.clear(salary);
    await user.type(salary, "350000");
    await user.click(screen.getByRole("button", { name: /Save Changes/ }));
    // The heading of the record, and the Pay tab's own table.
    await waitFor(() => expect(screen.getAllByText(/350,000/).length).toBeGreaterThan(1));
    expect(screen.queryByText(/300,000/)).toBeNull();
  });

  it("asks whether an allowance is for every month or one month only (PPL-05)", async () => {
    const user = userEvent.setup();
    const line = { employee_allowance_id: "al-1", label: "Relocation", kind: "ALLOWANCE", amount: "60000", periodicity: "ONE_OFF", effective_on: "2026-12-01", in_gross: true, is_taxable: true };
    renderScreen(<EmployeeDetail employee={{ ...EMPLOYEE, base_salary: "300000.00" } as api.Employee} onChanged={() => {}} />, {
      path: "/?tab=Pay",
      routes: { "/employees/emp-1/pay": { base_salary: 300000, currency: "XAF", lines: [line], monthly_gross: 300000 } },
    });
    // The list says which month a one-month line is for, and leaves it out of the monthly total.
    expect(await screen.findByText("December 2026 only")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Add an Allowance" }));
    await user.type(screen.getByRole("textbox", { name: /Label/ }), "Moving house");
    await user.type(screen.getByRole("textbox", { name: /Amount/ }), "80000");
    expect(screen.queryByRole("combobox", { name: /Month/ })).toBeNull();
    await user.click(screen.getByRole("radio", { name: "One Month Only" }));
    expect(screen.getByRole("combobox", { name: /Month/ })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Add Allowance" }));
    const now = new Date();
    const first = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-01`;
    await waitFor(() => expect(addEmployeeAllowance).toHaveBeenCalledWith("emp-1", expect.objectContaining({ label: "Moving house", amount: 80000, periodicity: "ONE_OFF", effective_on: first })));
    // The next one is for every month again.
    await user.click(await screen.findByRole("button", { name: "Add an Allowance" }));
    expect(screen.getByRole("radio", { name: "Every Month" })).toBeChecked();
  });

  it("offers no pay fields to somebody whose role does not show pay (PEO-29)", async () => {
    openForm({ ...EMPLOYEE, base_salary: null, bank_block: null, pay_hidden: true } as unknown as api.Employee);
    await screen.findByRole("textbox", { name: /Full Name/ });
    expect(screen.queryByRole("textbox", { name: /Base Salary/ })).toBeNull();
    expect(screen.queryByRole("textbox", { name: /Account Number/ })).toBeNull();
    expect(screen.getByText(/Your role does not show pay/)).toBeInTheDocument();
  });

  it("sends a new licence scan with the licence it renews (PEO-05)", async () => {
    const user = userEvent.setup();
    updateEmployeeDocument.mockResolvedValue({ document_id: "doc-2" });
    // The one it already renewed is kept on file: the form opens on the current one.
    employeeDocuments.mockResolvedValue([
      { document_id: "doc-old", document_type_code: "EMP_DRIVING_LICENCE", document_number: "L-1", issued_on: "2016-01-04", expires_on: "2021-01-04", has_file: true },
      { document_id: "doc-now", document_type_code: "EMP_DRIVING_LICENCE", document_number: "L-1", issued_on: "2021-01-04", expires_on: "2026-12-30", has_file: true },
    ]);
    const { baseElement } = openForm({ ...EMPLOYEE, is_driver: true } as api.Employee);
    await waitFor(() => expect(screen.getByRole("textbox", { name: /Valid Until/ })).toHaveValue("30/12/2026"));
    const file = new File(["%PDF-1.4"], "renewed.pdf", { type: "application/pdf" });
    await user.upload(baseElement.querySelector('input[type="file"]') as HTMLInputElement, file);
    await user.click(screen.getByRole("button", { name: /Save Changes/ }));
    await waitFor(() => expect(updateEmployeeDocument).toHaveBeenCalled());
    expect(updateEmployeeDocument.mock.calls[0][1]).toBe("doc-now");
    expect(updateEmployeeDocument.mock.calls[0][2]).toMatchObject({ file_name: "renewed.pdf" });
    expect(updateEmployeeDocument.mock.calls[0][2].file_data_url).toMatch(/^data:/);
  });

  it("warns that the ID card is somebody else's on file, and offers their record (PEO-17)", async () => {
    samePerson.mockResolvedValue([
      { employee_id: "emp-7", full_name: "Ada Second", staff_no: "SLAS-007", job_title: null, status: "ACTIVE", same_id: true, same_cnps: false },
    ]);
    openForm({ ...EMPLOYEE, id_document_number: "112233445" } as api.Employee);
    expect(await screen.findByText("Same ID card number as Ada Second, SLAS-007.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open Their Record" })).toHaveAttribute("href", "/hr/employees?focus=emp-7");
    expect(samePerson).toHaveBeenCalledWith({ id_document_number: "112233445", cnps_number: null, except: "emp-1" });
    // A warning: Save is still offered.
    expect(screen.getByRole("button", { name: /Save Changes/ })).toBeEnabled();
  });
});

describe("Employee 360: the record in words", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    employeeDocuments.mockResolvedValue([]);
  });
  const fact = (label: string) => screen.getByText(label).nextElementSibling?.textContent;

  it("shows the work injury rate the person carries (PAY-28)", () => {
    renderScreen(<ProfilePanel e={{ ...EMPLOYEE, risk_class_rate: "0.0250", employment_type: "CDD" }} />);
    expect(fact("CNPS work injury rate")).toBe("2.5%, their own");
    expect(fact("Contract type")).toBe("Fixed Term (CDD)");
  });

  it("leaves out the Pay tab when pay is hidden (PEO-29)", async () => {
    renderScreen(<EmployeeDetail employee={{ ...EMPLOYEE, pay_hidden: true }} onChanged={() => {}} />);
    expect(await screen.findByRole("button", { name: "Profile" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Pay" })).toBeNull();
  });

  it("opens this person's login, not the whole list of users (PEO-31)", async () => {
    employeeAccount.mockResolvedValue({ employee_id: "emp-1", provisioned: true, accounts: [{ user_id: "user-9" }], suggested: null });
    function Where() {
      const at = useLocation();
      return <output aria-label="where">{at.pathname + at.search}</output>;
    }
    renderScreen(
      <>
        <EmployeeDetail employee={EMPLOYEE} onChanged={() => {}} />
        <Where />
      </>,
    );
    await userEvent.click(await screen.findByRole("button", { name: "Open Their Account" }));
    expect(screen.getByLabelText("where").textContent).toBe("/control/users?user=user-9");
  });

  it("writes a salary in the currency saved on the record, at the top and on the Pay tab (PPL-25)", async () => {
    const paid = { ...EMPLOYEE, base_salary: "1500.00", salary_currency: "EUR" } as api.Employee;
    const line = { employee_allowance_id: "a-1", employee_id: "emp-1", label: "Housing", kind: "HOUSING", amount: "250.00", currency: null, periodicity: "MONTHLY", is_taxable: true, in_gross: true };
    renderScreen(<EmployeeDetail employee={paid} onChanged={() => {}} />, {
      routes: { "/employees/emp-1/pay": { base_salary: 1500, currency: "EUR", lines: [line], monthly_gross: 1750 } },
    });
    expect(await screen.findByText(/Base 1,500\.00 EUR/)).toBeInTheDocument();
    await userEvent.click(await screen.findByRole("button", { name: /^Pay( \d+)?$/ }));
    for (const amount of ["1,500.00 EUR", "250.00 EUR", "1,750.00 EUR"]) expect(await screen.findByText(amount)).toBeInTheDocument();
    expect(screen.queryByText(/XAF/)).toBeNull();
  });

  it("leaves a salary in francs as it was, and one with no currency saved", async () => {
    for (const salary_currency of ["XAF", null]) {
      const view = renderScreen(<EmployeeDetail employee={{ ...EMPLOYEE, base_salary: "300000.00", salary_currency } as api.Employee} onChanged={() => {}} />);
      expect(await screen.findByText(/Base 300,000 XAF/)).toBeInTheDocument();
      view.unmount();
    }
  });
});
