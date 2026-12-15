/**
 * Employee papers (15280): the Required Documents settings behind the gear on
 * the roster, and the checklist on a person's Documents tab.
 *
 * Owner decisions of 15/12/2026, as the screen shows them: one choice per
 * document (not required, everyone, drivers only, foreign staff only); Request
 * Documents ticks what is missing and hands back a link to send by chat; a
 * paper the employee sent is accepted (with its expiry when it lapses) or sent
 * back with a reason.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

const papersSettings = vi.fn();
const savePapersSettings = vi.fn();
const employeePapers = vi.fn();
const requestEmployeePapers = vi.fn();
const reviewEmployeeDocument = vi.fn();
const employeeDocumentTypes = vi.fn();

vi.mock("@/lib/hr-api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/hr-api")>("@/lib/hr-api");
  return {
    ...actual,
    papersSettings: (...a: unknown[]) => papersSettings(...a),
    savePapersSettings: (...a: unknown[]) => savePapersSettings(...a),
    employeePapers: (...a: unknown[]) => employeePapers(...a),
    requestEmployeePapers: (...a: unknown[]) => requestEmployeePapers(...a),
    reviewEmployeeDocument: (...a: unknown[]) => reviewEmployeeDocument(...a),
    employeeDocumentTypes: (...a: unknown[]) => employeeDocumentTypes(...a),
  };
});

import type * as api from "@/lib/hr-api";
import { EmployeePapersSettingsDialog } from "./employee-papers-settings";
import { EmployeePapersPanel } from "./employee-papers-panel";

const SETTINGS: api.PapersSettingRow[] = [
  { document_type_id: "t-id", code: "EMP_ID_CARD", name: "National ID card (CNI) / Passport", requires_expiry: true, is_required: true, employee_scope: "ALL" },
  { document_type_id: "t-dl", code: "EMP_DRIVING_LICENCE", name: "Driving licence", requires_expiry: true, is_required: true, employee_scope: "DRIVERS" },
  { document_type_id: "t-cnps", code: "EMP_CNPS", name: "CNPS registration", requires_expiry: false, is_required: false, employee_scope: "ALL" },
];

const item = (over: Partial<api.PaperItem>): api.PaperItem => ({
  document_type_id: "t-id",
  code: "EMP_ID_CARD",
  name: "National ID card (CNI) / Passport",
  scope: "ALL",
  requires_expiry: true,
  status: "MISSING",
  document_id: null,
  expires_on: null,
  request_id: null,
  request_status: null,
  review_note: null,
  ...over,
});

const papers = (over: Partial<api.EmployeePapers> = {}): api.EmployeePapers => ({
  state: "MISSING",
  items: [item({})],
  to_check: [],
  requests: [],
  email: "line@example.test",
  link_expires_at: null,
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  employeeDocumentTypes.mockResolvedValue(SETTINGS.map(({ document_type_id, code, name }) => ({ document_type_id, code, name })));
});

describe("Required Documents settings", () => {
  it("shows each document's current choice and saves only what changed", async () => {
    papersSettings.mockResolvedValue(SETTINGS);
    savePapersSettings.mockResolvedValue({ items: SETTINGS, recomputed: { people: 12, changed: 3 } });
    const onSaved = vi.fn();
    renderScreen(<EmployeePapersSettingsDialog open onClose={() => {}} onSaved={onSaved} />);

    const cnps = await screen.findByLabelText("CNPS registration");
    expect(screen.getByLabelText("Driving licence")).toHaveValue("DRIVERS");
    expect(cnps).toHaveValue("NONE");

    const save = screen.getByRole("button", { name: "Save" });
    expect(save).toBeDisabled();
    await userEvent.selectOptions(cnps, "ALL");
    await userEvent.click(save);

    await waitFor(() =>
      expect(savePapersSettings).toHaveBeenCalledWith([{ document_type_id: "t-cnps", is_required: true, employee_scope: "ALL" }]),
    );
    expect(onSaved).toHaveBeenCalled();
  });

  it("switching a document off keeps the people it was asked of", async () => {
    papersSettings.mockResolvedValue(SETTINGS);
    savePapersSettings.mockResolvedValue({ items: SETTINGS, recomputed: { people: 1, changed: 0 } });
    renderScreen(<EmployeePapersSettingsDialog open onClose={() => {}} />);
    await userEvent.selectOptions(await screen.findByLabelText("Driving licence"), "NONE");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(savePapersSettings).toHaveBeenCalledWith([{ document_type_id: "t-dl", is_required: false, employee_scope: "DRIVERS" }]),
    );
  });
});

describe("the Documents tab checklist", () => {
  it("names each must-have paper with its status", async () => {
    employeePapers.mockResolvedValue(
      papers({ items: [item({}), item({ document_type_id: "t-dl", name: "Driving licence", status: "REJECTED", review_note: "Too blurry", request_status: "REJECTED", request_id: "r-1" })] }),
    );
    renderScreen(<EmployeePapersPanel employeeId="emp-1" canEdit onChanged={() => {}} />);
    expect(await screen.findByText("Papers Missing")).toBeInTheDocument();
    expect(screen.getByText("Missing")).toBeInTheDocument();
    expect(screen.getByText("Sent Back")).toBeInTheDocument();
    expect(screen.getByText("Too blurry")).toBeInTheDocument();
  });

  it("Request Documents ticks what is missing, sends it, and hands back the link", async () => {
    employeePapers.mockResolvedValue(papers({ email: null }));
    requestEmployeePapers.mockResolvedValue({ requests: [], link_url: "https://smartls.cm/careers/staff/tok", link_expires_at: "2027-01-15", emailed_to: null });
    renderScreen(<EmployeePapersPanel employeeId="emp-1" canEdit onChanged={() => {}} />);

    await userEvent.click(await screen.findByRole("button", { name: "Request Documents" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("No email address on file. You will get a link to send them by chat.")).toBeInTheDocument();
    expect(await within(dialog).findByRole("checkbox", { name: "National ID card (CNI) / Passport" })).toBeChecked();
    expect(within(dialog).getByRole("checkbox", { name: "CNPS registration" })).not.toBeChecked();
    await userEvent.click(within(dialog).getByRole("button", { name: "Request Document" }));

    await waitFor(() => expect(requestEmployeePapers).toHaveBeenCalledWith("emp-1", { document_type_ids: ["t-id"], note: null, due_on: null }));
    expect(await screen.findByDisplayValue("https://smartls.cm/careers/staff/tok")).toBeInTheDocument();
  });

  it("a paper the employee sent is accepted with its expiry date", async () => {
    employeePapers.mockResolvedValue(papers({ state: "TO_CHECK", items: [item({ status: "TO_CHECK", document_id: "d-9" })] }));
    reviewEmployeeDocument.mockResolvedValue(papers({ state: "COMPLETE" }));
    renderScreen(<EmployeePapersPanel employeeId="emp-1" canEdit onChanged={() => {}} />);

    await userEvent.click(await screen.findByRole("button", { name: "Accept" }));
    const dialog = await screen.findByRole("dialog");
    const accept = within(dialog).getByRole("button", { name: "Accept" });
    expect(accept).toBeDisabled();
    await userEvent.type(within(dialog).getByLabelText(/Expires On/), "01/05/2031");
    await userEvent.click(accept);
    await waitFor(() =>
      expect(reviewEmployeeDocument).toHaveBeenCalledWith("emp-1", "d-9", { decision: "ACCEPT", document_number: null, expires_on: "2031-05-01" }),
    );
  });

  it("sending a paper back asks for the reason the employee will read", async () => {
    employeePapers.mockResolvedValue(papers({ state: "TO_CHECK", items: [item({ status: "TO_CHECK", document_id: "d-9" })] }));
    reviewEmployeeDocument.mockResolvedValue(papers());
    renderScreen(<EmployeePapersPanel employeeId="emp-1" canEdit onChanged={() => {}} />);

    await userEvent.click(await screen.findByRole("button", { name: "Reject" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("What Is Wrong")).toBeInTheDocument();
    await userEvent.type(within(dialog).getByRole("textbox"), "The photo is blurred");
    await userEvent.click(within(dialog).getByRole("button", { name: "Send Back" }));
    await waitFor(() =>
      expect(reviewEmployeeDocument).toHaveBeenCalledWith("emp-1", "d-9", { decision: "REJECT", note: "The photo is blurred" }),
    );
  });

  it("a role that cannot edit sees the statuses and no buttons", async () => {
    employeePapers.mockResolvedValue(papers({ state: "TO_CHECK", items: [item({ status: "TO_CHECK", document_id: "d-9" })] }));
    renderScreen(<EmployeePapersPanel employeeId="emp-1" canEdit={false} onChanged={() => {}} />);
    expect(await screen.findByText("To Check")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Request Documents" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Accept" })).toBeNull();
  });
});
