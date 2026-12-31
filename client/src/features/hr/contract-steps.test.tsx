/**
 * Contracts, after the People & HR review of 22/12/2026.
 *
 * WHAT THESE PIN
 *
 *   - Mark Signed, End, Renew and Delete Draft ask first, everywhere (PEO-08).
 *   - A step is offered only where the server takes it: Renew on a signed term
 *     that ends, Upload Signed once somebody has the paper (PEO-14, PEO-41).
 *   - A contract past its end says so in red until HR acts (PEO-15).
 *   - A draft can be deleted, and is called a draft (PEO-10, PEO-41).
 *   - New Contract finds everybody, starts on the staff file's date and asks
 *     about a date more than a year away (PEO-11, PEO-34, PEO-40).
 *   - Send for Signature names the address, offers the others, and says when
 *     signing by link is switched off (PEO-13, PEO-27, PEO-39).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useLocation } from "react-router-dom";

import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";

const paged = vi.fn();
/** The staff picker's search: who the server answers with. */
const staff = vi.fn((_path: string): unknown => []);
vi.mock("@/lib/api-client", async () => {
  const m = await apiClientMock();
  return {
    ...m,
    tenantPaged: (p: string) => paged(p),
    tenant: (p: string, ...rest: unknown[]) =>
      p.startsWith("/employees?") ? Promise.resolve(staff(p)) : (m.tenant as (...a: unknown[]) => Promise<unknown>)(p, ...rest),
  };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock());

const calls = {
  setContractStatus: vi.fn(),
  renewContract: vi.fn(),
  deleteContract: vi.fn(),
  createContract: vi.fn(),
  listContracts: vi.fn(),
  getEmployee: vi.fn(),
  contractSendOptions: vi.fn(),
  sendContractToSign: vi.fn(),
};
vi.mock("@/lib/hr-api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/hr-api")>("@/lib/hr-api");
  return {
    ...actual,
    ...Object.fromEntries(
      Object.entries({
        setContractStatus: 1, renewContract: 1, deleteContract: 1, createContract: 1,
        listContracts: 1, getEmployee: 1, contractSendOptions: 1, sendContractToSign: 1,
      }).map(([name]) => [name, (...a: unknown[]) => calls[name as keyof typeof calls](...a)]),
    ),
  };
});

import type * as api from "@/lib/hr-api";
import { SendContractDialog } from "@/components/send-contract-dialog";
import { ContractsPage } from "./contracts";
import { canRenew, endsOn, isPastEnd, startsFar, takesSignedCopy } from "./contract-state";
import { EmployeeContracts } from "./employee-contracts";
import { NewContractForm } from "./new-contract";

const C = (over: Partial<api.Contract>): api.Contract =>
  ({
    hr_contract_id: "c1",
    employee_id: "e1",
    employee_name: "Ada Second",
    kind: "EMPLOYMENT",
    status: "SIGNED",
    effective_on: "2026-01-01",
    end_on: "2099-12-31",
    doc_number: "CTR-2026-0004",
    ...over,
  }) as api.Contract;

const reply = (rows: unknown[]) => ({ data: rows, total: rows.length, limit: 25, offset: 0, hasMore: false, meta: null });
function Where() {
  const at = useLocation();
  return <output aria-label="where">{at.pathname + at.search}</output>;
}
/** The table; the same rows are drawn as cards for a phone. */
const table = async () => within(await screen.findByRole("table"));
const list = (rows: api.Contract[], lapsing: Record<string, unknown> = { probation: [], expiring: [] }) => {
  paged.mockImplementation(async () => reply(rows));
  return renderScreen(
    <>
      <ContractsPage />
      <Where />
    </>,
    { routes: { "/contracts/lapsing": lapsing }, path: "/hr/contracts" },
  );
};

beforeEach(() => {
  paged.mockReset();
  for (const fn of Object.values(calls)) fn.mockReset().mockResolvedValue({});
  calls.listContracts.mockResolvedValue([]);
});

describe("what a contract is, and what it takes", () => {
  it("is past its end only while it is still with the person", () => {
    const today = "2026-12-22";
    expect(isPastEnd(C({ end_on: "2026-12-21" }), today)).toBe(true);
    expect(isPastEnd(C({ end_on: "2026-12-22" }), today)).toBe(false);
    expect(isPastEnd(C({ end_on: "2026-12-21", status: "ENDED" }), today)).toBe(false);
    expect(isPastEnd(C({ end_on: null }), today)).toBe(false);
  });
  it("renews a signed term that ends, and nothing else", () => {
    expect(canRenew(C({}))).toBe(true);
    expect(canRenew(C({ end_on: null }))).toBe(false);
    expect(canRenew(C({ status: "ISSUED" }))).toBe(false);
    expect(canRenew(C({ kind: "AMENDMENT" }))).toBe(false);
  });
  it("takes a signed scan once it has been issued", () => {
    expect([C({ status: "DRAFT" }), C({ status: "ISSUED" }), C({}), C({ status: "ENDED" })].map(takesSignedCopy)).toEqual([false, true, true, false]);
  });
  it("shows the day an ended contract ended", () => {
    expect(endsOn(C({ status: "ENDED", ended_on: "2026-11-30" }))).toBe("2026-11-30");
    expect(endsOn(C({}))).toBe("2099-12-31");
  });
  it("calls more than a year ahead far", () => {
    expect(startsFar("2027-12-22", "2026-12-22")).toBe(false);
    expect(startsFar("2027-12-23", "2026-12-22")).toBe(true);
    expect(startsFar(null, "2026-12-22")).toBe(false);
  });
});

describe("the list asks before it acts (PEO-08)", () => {
  it.each([
    ["End", "SIGNED", "End Ada Second's contract?", "End Contract", () => expect(calls.setContractStatus).toHaveBeenCalledWith("c1", "ENDED")],
    ["Mark Signed", "ISSUED", "Mark Ada Second's contract as signed?", "Mark Signed", () => expect(calls.setContractStatus).toHaveBeenCalledWith("c1", "SIGNED")],
    ["Delete Draft", "DRAFT", "Delete the draft for Ada Second?", "Delete Draft", () => expect(calls.deleteContract).toHaveBeenCalledWith("c1")],
  ])("%s", async (button, status, question, confirm, done) => {
    const user = userEvent.setup();
    list([C({ status })]);
    await user.click(await (await table()).findByRole("button", { name: button }));
    const ask = await screen.findByRole("dialog", { name: question });
    expect(calls.setContractStatus).not.toHaveBeenCalled();
    expect(calls.deleteContract).not.toHaveBeenCalled();
    await user.click(within(ask).getByRole("button", { name: confirm }));
    await waitFor(done);
  });

  it("does nothing when the answer is no", async () => {
    const user = userEvent.setup();
    list([C({})]);
    await user.click(await (await table()).findByRole("button", { name: "End" }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Cancel" }));
    expect(calls.setContractStatus).not.toHaveBeenCalled();
  });

  it("Renew opens the renewal that is already there instead of making a second (PEO-09)", async () => {
    const user = userEvent.setup();
    calls.renewContract.mockResolvedValue({ ...C({ hr_contract_id: "c2", status: "DRAFT" }), already_renewed: true });
    list([C({})]);
    await user.click(await (await table()).findByRole("button", { name: "Renew" }));
    await user.click(await screen.findByRole("button", { name: "Create the Renewal" }));
    await waitFor(() => expect(screen.getByLabelText("where").textContent).toBe("/hr/contracts/c2"));
    expect(await screen.findByText(/already has a renewal/)).toBeInTheDocument();
  });
});

describe("a deleted draft leaves the list at once (PPL-17)", () => {
  const removeIt = async (user: ReturnType<typeof userEvent.setup>) => {
    const button = await (await table()).findByRole("button", { name: "Delete Draft" });
    // The list has been read once; the read after the delete is still on its way.
    paged.mockImplementation(() => new Promise(() => {}));
    await user.click(button);
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Delete Draft" }));
  };

  it("without waiting for the list to be read again", async () => {
    const user = userEvent.setup();
    list([C({ status: "DRAFT", doc_number: null }), C({ hr_contract_id: "c2", employee_id: "e2", employee_name: "Bea Third" })]);
    await removeIt(user);
    await waitFor(() => expect(screen.queryByText("Ada Second")).toBeNull());
    expect((await screen.findAllByText("Bea Third")).length).toBeGreaterThan(0);
  });

  it("and says nothing is wrong when it was gone already", async () => {
    const user = userEvent.setup();
    const { ApiError } = await import("@/lib/api-client");
    calls.deleteContract.mockRejectedValue(new ApiError("NOT_FOUND", "Contract not found", 404));
    list([C({ status: "DRAFT", doc_number: null })]);
    await removeIt(user);
    await waitFor(() => expect(screen.queryByText("Ada Second")).toBeNull());
    expect(screen.queryByText(/not found/i)).toBeNull();
  });
});

describe("an Issue the server refuses names the box (PPL-18)", () => {
  it("and opens the contract on it", async () => {
    const user = userEvent.setup();
    const { ApiError } = await import("@/lib/api-client");
    calls.setContractStatus.mockRejectedValue(
      new ApiError("CONTRACT_INCOMPLETE", "This contract cannot be issued yet: Classification is empty.", 422, {
        review: [{ level: "error", code: "missing_field", message: "Classification is empty.", field: "job_category" }],
      } as never),
    );
    list([C({ status: "DRAFT", doc_number: null })]);
    await user.click(await (await table()).findByRole("button", { name: "Issue Contract" }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: /^Issue/ }));
    const said = await screen.findByRole("alert");
    expect(said).toHaveTextContent("This contract cannot be issued yet");
    expect(said).toHaveTextContent("Classification is empty.");
    await user.click(within(said).getByRole("button", { name: "Go to the Box" }));
    await waitFor(() => expect(screen.getByLabelText("where").textContent).toBe("/hr/contracts/c1?field=job_category"));
  });
});

describe("the list says what each contract is", () => {
  it("shows the number, and no Renew on a permanent contract", async () => {
    list([C({ end_on: null })]);
    expect(await (await table()).findByText("CTR-2026-0004")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Renew" })).toBeNull();
  });

  it("says in red that a contract is past its end, in the list and at the top (PEO-15)", async () => {
    list([C({ end_on: "2026-01-31" })], {
      probation: [],
      expiring: [],
      past_end: [{ hr_contract_id: "c1", employee_name: "Ada Second", end_on: "2026-01-31", days_left: -325 }],
    });
    expect(await (await table()).findByText("Past Its End")).toBeInTheDocument();
    expect(await screen.findByText(/Ended on 31 Jan 2026, not renewed or closed/)).toBeInTheDocument();
  });

  it("calls a renewal being written a draft, not an earlier term (PEO-41)", async () => {
    list([C({}), C({ hr_contract_id: "c2", status: "DRAFT", effective_on: null, doc_number: null })]);
    expect(await (await table()).findByRole("button", { name: "Show 1 draft" })).toBeInTheDocument();
    expect(screen.queryByText(/earlier term/)).toBeNull();
  });

  it("offers no document to somebody whose role does not show pay (PEO-07)", async () => {
    list([C({ pay_hidden: true, gross_salary: null })]);
    await (await table()).findByText("CTR-2026-0004");
    expect(screen.queryByRole("button", { name: /^View/ })).toBeNull();
  });
});

describe("New Contract", () => {
  const open = (person?: { employee_id: string; full_name: string }) => {
    const onCreated = vi.fn();
    calls.createContract.mockResolvedValue(C({ hr_contract_id: "new", status: "DRAFT" }));
    renderScreen(<NewContractForm person={person} onClose={() => {}} onCreated={onCreated} />, { routes: {} });
    return onCreated;
  };
  const ADA = { employee_id: "e1", full_name: "Ada Second" };

  it("starts a first contract on the day the staff file gives (PEO-40)", async () => {
    const user = userEvent.setup();
    calls.getEmployee.mockResolvedValue({ ...ADA, hired_on: "2026-12-01" });
    const onCreated = open(ADA);
    await waitFor(() => expect(screen.getByRole("textbox", { name: /Start Date/ })).toHaveValue("01/12/2026"));
    await user.click(screen.getByRole("button", { name: "Create Draft" }));
    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(calls.createContract.mock.calls[0][0]).toMatchObject({ employee_id: "e1", effective_on: "2026-12-01" });
  });

  it("asks for a language only where the company is allowed two (LAN-01)", async () => {
    calls.getEmployee.mockResolvedValue({ ...ADA, hired_on: "2026-12-01" });
    open(ADA);
    expect(await screen.findByText("Language")).toBeInTheDocument();
    cleanup();
    renderScreen(<NewContractForm person={ADA} onClose={() => {}} onCreated={vi.fn()} />, {
      routes: { "/document-templates/languages": { types: { EMPLOYMENT_CONTRACT: ["fr"] }, families: {} } },
    });
    await waitFor(() => expect(screen.queryByText("Language")).toBeNull());
    expect(screen.getByRole("button", { name: "Create Draft" })).toBeInTheDocument();
  });

  it("leaves the date to HR when there has been a contract before", async () => {
    calls.getEmployee.mockResolvedValue({ ...ADA, hired_on: "2020-02-01" });
    calls.listContracts.mockResolvedValue([C({})]);
    open(ADA);
    await waitFor(() => expect(calls.listContracts).toHaveBeenCalled());
    expect(screen.getByRole("textbox", { name: /Start Date/ })).toHaveValue("");
  });

  it("asks about a start more than a year away, and lets it through when confirmed (PEO-34)", async () => {
    const user = userEvent.setup();
    calls.getEmployee.mockResolvedValue({ ...ADA, hired_on: null });
    const onCreated = open(ADA);
    await user.type(await screen.findByRole("textbox", { name: /Start Date/ }), "15082066");
    await user.click(screen.getByRole("button", { name: "Create Draft" }));
    const ask = await screen.findByRole("dialog", { name: "Start more than a year from now?" });
    expect(ask.textContent).toMatch(/15 Aug 2066/);
    expect(calls.createContract).not.toHaveBeenCalled();
    await user.click(within(ask).getByRole("button", { name: "Create Draft" }));
    await waitFor(() => expect(onCreated).toHaveBeenCalled());
  });

  it("finds anybody by name, on the server (PEO-11)", async () => {
    const user = userEvent.setup();
    staff.mockImplementation((path) =>
      /q=zoe/.test(path) ? [{ employee_id: "e77", full_name: "Zoe Seventy-Seventh" }] : [{ employee_id: "e1", full_name: "Ada Second" }],
    );
    open();
    await user.click(await screen.findByRole("button", { name: "Employee" }));
    await user.type(await screen.findByRole("combobox", { name: "Search employees" }), "zoe");
    await user.click(await screen.findByRole("option", { name: /Zoe Seventy-Seventh/ }));
    await waitFor(() => expect(calls.getEmployee).toHaveBeenCalledWith("e77"));
  });
});

describe("Send for Signature (PEO-13, PEO-27, PEO-39)", () => {
  const open = (options: unknown) => {
    calls.contractSendOptions.mockResolvedValue(options);
    calls.sendContractToSign.mockImplementation(async (_id: string, body: { email: string }) => ({ sent_to: body.email }));
    const onSent = vi.fn();
    renderScreen(<SendContractDialog contractId="c1" onClose={() => {}} onSent={onSent} />, { routes: {} });
    return onSent;
  };

  it("names the address before sending, and sends to the one picked", async () => {
    const user = userEvent.setup();
    const onSent = open({
      external_signing: true,
      addresses: [
        { email: "typed@example.test", where: ["CONTRACT"] },
        { email: "own@example.test", where: ["PERSONAL"] },
      ],
    });
    // The one printed on the contract is picked to start with.
    expect(await screen.findByRole("radio", { name: /typed@example.test/ })).toBeChecked();
    await user.click(screen.getByRole("radio", { name: /own@example.test/ }));
    await user.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(onSent).toHaveBeenCalled());
    expect(calls.sendContractToSign).toHaveBeenCalledWith("c1", { email: "own@example.test" });
  });

  it("says why it cannot send when signing by link is switched off", async () => {
    open({ external_signing: false, addresses: [{ email: "typed@example.test", where: ["CONTRACT"] }] });
    expect(await screen.findByText("Signing by emailed link is switched off for your company")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
  });

  it("asks for an address when there is none", async () => {
    open({ external_signing: true, addresses: [] });
    expect(await screen.findByText("No email address on file")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
  });
});

describe("a person's Contracts tab (PEO-40)", () => {
  const PERSON = { employee_id: "e1", full_name: "Ada Second", status: "ACTIVE" as const };

  it("offers the first contract instead of an empty table", async () => {
    const user = userEvent.setup();
    renderScreen(<EmployeeContracts employee={PERSON} contracts={[]} onChanged={() => {}} />, { routes: {} });
    expect(screen.getByText("No contract yet")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "New Contract" }));
    const form = await screen.findByRole("dialog", { name: "New Contract · Ada Second" });
    // Already chosen: there is nobody to pick.
    expect(within(form).queryByRole("button", { name: "Employee" })).toBeNull();
  });

  it("offers no new contract for somebody who has left", () => {
    renderScreen(<EmployeeContracts employee={{ ...PERSON, status: "TERMINATED" }} contracts={[C({ status: "ENDED", ended_on: "2026-11-30" })]} onChanged={() => {}} />, { routes: {} });
    expect(screen.queryByRole("button", { name: "New Contract" })).toBeNull();
    expect(screen.getByText("30 Nov 2026")).toBeInTheDocument();
  });
});
