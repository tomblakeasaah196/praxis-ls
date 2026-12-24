/**
 * The first day and the last one on the employee page (15640).
 *
 * What HR relies on: every button says what it stops or starts before it does
 * it; End Employment sends the last day, the reason and the two ticked boxes;
 * a link from Discipline opens the same dialog with the reason chosen, once;
 * and the record says what is coming.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { choose } from "@/test/choose";
import { useLocation } from "react-router-dom";
import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

const getLeavingPreview = vi.fn();
const endEmployment = vi.fn();
const cancelEndEmployment = vi.fn();
const setEmployeeActive = vi.fn();
vi.mock("@/lib/hr-api", async () => ({
  ...(await vi.importActual<typeof import("@/lib/hr-api")>("@/lib/hr-api")),
  getLeavingPreview: (...a: unknown[]) => getLeavingPreview(...a),
  endEmployment: (...a: unknown[]) => endEmployment(...a),
  cancelEndEmployment: (...a: unknown[]) => cancelEndEmployment(...a),
  setEmployeeActive: (...a: unknown[]) => setEmployeeActive(...a),
}));

import type * as api from "@/lib/hr-api";
import { DepartureNote, EmployeeLifecycleActions } from "./employee-lifecycle";
import { leavingReason } from "./employee-form-model";

const ADA = { employee_id: "e-1", full_name: "Ada N.", status: "ACTIVE", hired_on: "2024-01-08" } as api.Employee;
const PREVIEW = {
  today: "2026-12-22",
  employee: ADA,
  is_self: false,
  logins_here: true,
  logins: [{ user_id: "u1", email: "ada@example.com" }],
  contracts: [{ hr_contract_id: "k1", doc_number: "CTR-7", kind: "EMPLOYMENT", status: "SIGNED" }],
  reports: [],
  heads: [],
};

const onChanged = vi.fn();
const onError = vi.fn();
const setup = () => userEvent.setup({ delay: null });

function Where() {
  return <output data-testid="where">{useLocation().search}</output>;
}
const actions = (e: Partial<api.Employee> = {}, path = "/hr/employees?focus=e-1") =>
  renderScreen(
    <>
      <EmployeeLifecycleActions employee={{ ...ADA, ...e }} onChanged={onChanged} onError={onError} />
      <Where />
    </>,
    { path },
  );

beforeEach(() => {
  vi.clearAllMocks();
  getLeavingPreview.mockResolvedValue(PREVIEW);
  endEmployment.mockImplementation(async (_id: string, body: { last_day: string }) => ({
    employee: { ...ADA, status: "TERMINATED", terminated_on: body.last_day },
    when: "now",
    logins_closed: 1,
    contracts_ended: 1,
  }));
});

describe("End Employment", () => {
  it("opens on today with both boxes ticked, and asks for the reason", async () => {
    const u = setup();
    actions();
    await u.click(screen.getByRole("button", { name: "End Employment" }));
    const dialog = await screen.findByRole("dialog");
    const login = await within(dialog).findByRole("checkbox", { name: /Close their login/ });
    expect(login).toBeChecked();
    expect(within(dialog).getByRole("checkbox", { name: /End their contract/ })).toBeChecked();

    await u.click(within(dialog).getByRole("button", { name: "End Employment" }));
    expect(await within(dialog).findByText("Choose why they are leaving.")).toBeInTheDocument();
    expect(endEmployment).not.toHaveBeenCalled();

    choose(within(dialog).getByRole("combobox", { name: /Reason/ }), "RESIGNATION");
    await u.click(login);
    await u.click(within(dialog).getByRole("button", { name: "End Employment" }));
    await waitFor(() =>
      expect(endEmployment).toHaveBeenCalledWith("e-1", {
        last_day: "2026-12-22", reason: "RESIGNATION", note: null, close_login: false, end_contract: true,
      }),
    );
    await waitFor(() => expect(onChanged).toHaveBeenCalledWith(expect.objectContaining({ status: "TERMINATED" })));
  });

  it("opens from a link with the reason chosen, and leaves the address clean", async () => {
    actions({}, "/hr/employees?focus=e-1&end=employment&reason=DISMISSAL");
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByRole("combobox", { name: /Reason/ })).toHaveValue("DISMISSAL");
    expect(screen.getByTestId("where")).toHaveTextContent("?focus=e-1");
    expect(screen.getByTestId("where")).not.toHaveTextContent("end=");
  });

  it("ignores a reason it does not know", async () => {
    actions({}, "/hr/employees?focus=e-1&end=employment&reason=NOPE");
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByRole("combobox", { name: /Reason/ })).toHaveValue("");
  });

  it("names who loses a manager, and refuses your own record", async () => {
    const u = setup();
    getLeavingPreview.mockResolvedValue({ ...PREVIEW, reports: [{ employee_id: "e-2", full_name: "Ben Fotso" }], heads: [{ scope_id: "s", name: "Finance" }] });
    const { unmount } = actions();
    await u.click(screen.getByRole("button", { name: "End Employment" }));
    expect(await screen.findByText("Report to them: Ben Fotso.")).toBeInTheDocument();
    expect(screen.getByText("They head: Finance.")).toBeInTheDocument();
    unmount();

    getLeavingPreview.mockResolvedValue({ ...PREVIEW, is_self: true });
    actions();
    await u.click(screen.getByRole("button", { name: "End Employment" }));
    expect(await screen.findByText("This is your own record")).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: /Reason/ })).not.toBeInTheDocument();
  });
});

describe("the buttons follow where the person stands", () => {
  it("suspends only after saying what stops", async () => {
    const u = setup();
    setEmployeeActive.mockResolvedValue({ ...ADA, status: "SUSPENDED" });
    actions();
    await u.click(screen.getByRole("button", { name: "Suspend" }));
    const ask = await screen.findByRole("dialog");
    expect(ask).toHaveTextContent("From today they are not paid");
    expect(setEmployeeActive).not.toHaveBeenCalled();
    await u.click(within(ask).getByRole("button", { name: "Suspend" }));
    await waitFor(() => expect(setEmployeeActive).toHaveBeenCalledWith("e-1", false));
  });

  it("offers Reactivate to somebody suspended and only Bring Back to a leaver", () => {
    const a = actions({ status: "SUSPENDED" });
    expect(screen.getByRole("button", { name: "Reactivate" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "End Employment" })).toBeInTheDocument();
    a.unmount();
    actions({ status: "TERMINATED" });
    expect(screen.getByRole("button", { name: "Bring Back" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "End Employment" })).not.toBeInTheDocument();
  });
});

describe("what the record says is coming", () => {
  const note = (e: Partial<api.Employee>, canEdit = true) =>
    renderScreen(<DepartureNote employee={{ ...ADA, ...e }} canEdit={canEdit} onChanged={onChanged} onError={onError} />);

  it("says when a pending person starts, or that the date is missing", () => {
    const a = note({ status: "PENDING", hired_on: "2027-01-04" });
    expect(screen.getByText("Starts on 04/01/2027")).toBeInTheDocument();
    a.unmount();
    note({ status: "PENDING", hired_on: null });
    expect(screen.getByText("No start date yet")).toBeInTheDocument();
  });

  it("lets HR take back a departure that has not happened, and a reader only read it", async () => {
    const u = setup();
    cancelEndEmployment.mockResolvedValue(ADA);
    const leaving = { terminated_on: "2026-12-31", termination_reason: "RESIGNATION", leaving_end_contract: true };
    const a = note(leaving);
    expect(screen.getByText("Leaving on 31/12/2026")).toBeInTheDocument();
    await u.click(screen.getByRole("button", { name: "They Are Staying" }));
    await u.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "They Are Staying" }));
    await waitFor(() => expect(cancelEndEmployment).toHaveBeenCalledWith("e-1"));
    a.unmount();
    note(leaving, false);
    expect(screen.queryByRole("button", { name: "They Are Staying" })).not.toBeInTheDocument();
  });

  it("promises to close and to end only what there is", async () => {
    const leaving = { terminated_on: "2026-12-31", termination_reason: "RESIGNATION", leaving_close_login: true, leaving_end_contract: true };
    const a = note(leaving);
    expect(await screen.findByText(/ends their contract/)).toBeInTheDocument();
    a.unmount();
    getLeavingPreview.mockResolvedValue({ ...PREVIEW, logins: [], contracts: [] });
    note(leaving);
    await waitFor(() => expect(screen.queryByText(/ends their contract/)).not.toBeInTheDocument());
    expect(screen.queryByText(/closes their login/)).not.toBeInTheDocument();
  });

  it("shows nothing for somebody at work", () => {
    note({});
    expect(screen.queryByText(/on \d\d\//)).not.toBeInTheDocument();
  });

  it("reads our reasons as words and an older record's as it was typed", () => {
    expect(leavingReason("END_OF_CONTRACT")).toBe("End of contract");
    expect(leavingReason("Moved abroad")).toBe("Moved abroad");
    expect(leavingReason(null)).toBeNull();
  });
});
