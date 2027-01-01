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
import type { ReactElement } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { choose } from "@/test/choose";

import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";
import type { NavAccess } from "@/lib/nav-access";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

const fetchVaultPreview = vi.fn(async (..._a: unknown[]) => ({ kind: "download", reason: "type" }));
vi.mock("@/lib/vault-file", async () => {
  const actual = await vi.importActual<typeof import("@/lib/vault-file")>("@/lib/vault-file");
  return { ...actual, fetchVaultPreview: (...a: unknown[]) => fetchVaultPreview(...a) };
});
/** A shell whose role holds these grants, and no others. */
const holding = (actions: NavAccess["actions"], ui: ReactElement) => (
  <ShellContext.Provider
    value={{
      access: { modules: Object.keys(actions || {}), groups: [], byGroup: {}, isCeo: false, version: "v", actions },
      ready: true, resolved: true, prefs: EMPTY_SHELL_PREFS, setPrefs: () => {}, grantNotice: null, dismissGrantNotice: () => {},
    }}
  >
    {ui}
  </ShellContext.Provider>
);

const papersSettings = vi.fn();
const savePapersSettings = vi.fn();
const employeePapers = vi.fn();
const requestEmployeePapers = vi.fn();
const papersRequestOptions = vi.fn();
const reviewEmployeeDocument = vi.fn();
const mergeEmployeePapers = vi.fn();
const employeeDocumentTypes = vi.fn();
const addEmployeeDocument = vi.fn();
const getEmployee = vi.fn(async (..._a: unknown[]): Promise<unknown> => ({}));

vi.mock("@/lib/hr-api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/hr-api")>("@/lib/hr-api");
  return {
    ...actual,
    papersSettings: (...a: unknown[]) => papersSettings(...a),
    savePapersSettings: (...a: unknown[]) => savePapersSettings(...a),
    employeePapers: (...a: unknown[]) => employeePapers(...a),
    requestEmployeePapers: (...a: unknown[]) => requestEmployeePapers(...a),
    papersRequestOptions: (...a: unknown[]) => papersRequestOptions(...a),
    reviewEmployeeDocument: (...a: unknown[]) => reviewEmployeeDocument(...a),
    mergeEmployeePapers: (...a: unknown[]) => mergeEmployeePapers(...a),
    employeeDocumentTypes: (...a: unknown[]) => employeeDocumentTypes(...a),
    addEmployeeDocument: (...a: unknown[]) => addEmployeeDocument(...a),
    getEmployee: (...a: unknown[]) => getEmployee(...a),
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
  doubles: [],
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
    choose(cnps, "ALL");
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
    choose(await screen.findByLabelText("Driving licence"), "NONE");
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

  const FROM = { subject: "Documents requested", from: { mailboxes: [], company: "hr@company.test", selected: null }, conversation: null };

  it("Request Documents is the email window of every other: To, people in copy and the subject (MAI-40)", async () => {
    employeePapers.mockResolvedValue(papers());
    papersRequestOptions.mockResolvedValue({ ...FROM, to: "line@example.test" });
    requestEmployeePapers.mockResolvedValue({ requests: [], link_url: null, link_expires_at: "2027-01-15", emailed_to: "own@example.test" });
    renderScreen(<EmployeePapersPanel employeeId="emp-1" canEdit onChanged={() => {}} />);
    await userEvent.click(await screen.findByRole("button", { name: "Request Documents" }));
    const dialog = await screen.findByRole("dialog");
    const to = await within(dialog).findByRole("textbox", { name: /^To/ });
    expect(to).toHaveValue("line@example.test");
    expect(within(dialog).getByRole("textbox", { name: "From" })).toHaveValue("hr@company.test");
    // Said beside Cc before anybody is added, and not behind an ⓘ: it changes whom one puts there (MAI-43).
    const hint = "People in copy open the same link and can send papers too.";
    expect(within(dialog).getByText(hint)).toBeVisible();
    expect(within(dialog).getByRole("combobox", { name: /^Cc/ })).toHaveAccessibleDescription(hint);
    expect(within(dialog).queryByRole("button", { name: "About Cc" })).toBeNull();
    await userEvent.clear(to);
    await userEvent.type(to, "not one");
    await userEvent.click(within(dialog).getByRole("button", { name: "Request Document" }));
    expect(await within(dialog).findByText("Enter a valid email address.")).toBeInTheDocument();
    expect(requestEmployeePapers).not.toHaveBeenCalled();
    // Emptied, it would leave for the address on file, the one just removed.
    await userEvent.clear(to);
    await userEvent.click(within(dialog).getByRole("button", { name: "Request Document" }));
    expect(await within(dialog).findByText("Enter a valid email address.")).toBeInTheDocument();
    expect(requestEmployeePapers).not.toHaveBeenCalled();
    await userEvent.type(to, "own@example.test");
    const subject = within(dialog).getByRole("textbox", { name: /^Subject/ });
    await userEvent.clear(subject);
    await userEvent.type(subject, "Your file");
    await userEvent.click(within(dialog).getByRole("button", { name: "Request Document" }));
    await waitFor(() => expect(requestEmployeePapers).toHaveBeenCalledWith("emp-1", {
      document_type_ids: ["t-id"], note: null, due_on: null, to: "own@example.test", mail: { subject: "Your file" },
    }));
    expect(await screen.findByText("Emailed to own@example.test.")).toBeInTheDocument();
  });

  it("Request Documents ticks what is missing, sends it, and hands back the link", async () => {
    employeePapers.mockResolvedValue(papers({ email: null }));
    papersRequestOptions.mockResolvedValue({ ...FROM, to: "" });
    requestEmployeePapers.mockResolvedValue({ requests: [], link_url: "https://smartls.cm/careers/staff/tok", link_expires_at: "2027-01-15", emailed_to: null });
    renderScreen(<EmployeePapersPanel employeeId="emp-1" canEdit onChanged={() => {}} />);

    await userEvent.click(await screen.findByRole("button", { name: "Request Documents" }));
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText("No email address on file. You will get a link to send them by chat.")).toBeInTheDocument();
    expect(await within(dialog).findByRole("checkbox", { name: "National ID card (CNI) / Passport" })).toBeChecked();
    expect(within(dialog).getByRole("checkbox", { name: "CNPS registration" })).not.toBeChecked();
    // Somebody in copy of an email nobody receives: it is asked, never dropped.
    const cc = within(dialog).getByRole("combobox", { name: /^Cc/ });
    await userEvent.type(cc, "chief@example.test{Enter}");
    await userEvent.click(within(dialog).getByRole("button", { name: "Request Document" }));
    expect(await within(dialog).findByText("Enter a valid email address.")).toBeInTheDocument();
    expect(requestEmployeePapers).not.toHaveBeenCalled();
    await userEvent.click(within(dialog).getByRole("button", { name: /chief@example.test/ }));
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

/* Owner's test, 31/12/2026: HR opens a paper before deciding, and a paper is one line. */
describe("checking a paper", () => {
  const SENT = { document_id: "d-9", document_type_id: "t-id", name: "National ID card (CNI) / Passport", requires_expiry: true, completes: false, document_number: null, issued_on: null, expires_on: null };
  const FILE = { document_id: "d-9", employee_id: "emp-1", document_type_name: "National ID card (CNI) / Passport", vault_id: "v-9", has_file: true, original_name: "card.pdf" } as api.EmployeeDocument;

  it("View opens the file on both kinds of row, for a role that cannot edit too", async () => {
    employeePapers.mockResolvedValue(papers({
      state: "TO_CHECK",
      items: [item({ status: "TO_CHECK", document_id: "d-9" })],
      to_check: [SENT, { ...SENT, document_id: "d-10", document_type_id: "t-x", name: "Diploma", requires_expiry: false }],
    }));
    renderScreen(<EmployeePapersPanel employeeId="emp-1" canEdit={false} docs={[FILE, { ...FILE, document_id: "d-10", vault_id: "v-10" }]} onChanged={() => {}} />);
    expect(await screen.findByRole("button", { name: "View Diploma" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "View National ID card (CNI) / Passport" }));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Accept" })).toBeNull();
  });

  it("whoever may accept opens the file with that right alone; a reader needs the Library", async () => {
    employeePapers.mockResolvedValue(papers({ state: "TO_CHECK", items: [item({ status: "TO_CHECK", document_id: "d-9" })], to_check: [SENT] }));
    const panel = (canEdit: boolean) => <EmployeePapersPanel employeeId="emp-1" canEdit={canEdit} docs={[FILE]} onChanged={() => {}} />;

    const decides = renderScreen(holding({ "MOD-02": ["edit"] }, panel(true)));
    await userEvent.click(await screen.findByRole("button", { name: /^View/ }));
    await waitFor(() => expect(fetchVaultPreview).toHaveBeenCalledWith("v-9", "/api/tenant/employees/emp-1/documents/d-9"));
    decides.unmount();

    const reads = renderScreen(holding({ "MOD-02": [], "MOD-64": [] }, panel(false)));
    await userEvent.click(await screen.findByRole("button", { name: /^View/ }));
    await waitFor(() => expect(fetchVaultPreview).toHaveBeenLastCalledWith("v-9", undefined));
    reads.unmount();

    renderScreen(holding({ "MOD-02": [] }, panel(false)));
    await screen.findByText("To Check");
    expect(screen.queryByRole("button", { name: /^View/ })).toBeNull();
  });

  it("no View for a paper that states a pay this reader does not see; it can still be decided", async () => {
    employeePapers.mockResolvedValue(papers({ state: "TO_CHECK", items: [item({ status: "TO_CHECK", document_id: "d-9" })], to_check: [SENT] }));
    renderScreen(holding({ "MOD-02": ["edit"], "MOD-64": [] }, <EmployeePapersPanel employeeId="emp-1" canEdit docs={[{ ...FILE, pay_hidden: true }]} onChanged={() => {}} />));
    expect(await screen.findByRole("button", { name: "Accept" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^View/ })).toBeNull();
  });

  it("no View for a paper with no file, nor before the documents are here", async () => {
    employeePapers.mockResolvedValue(papers({ state: "TO_CHECK", items: [item({ status: "TO_CHECK", document_id: "d-9" })], to_check: [SENT] }));
    renderScreen(<EmployeePapersPanel employeeId="emp-1" canEdit docs={null} onChanged={() => {}} />);
    await screen.findByRole("button", { name: "Accept" });
    expect(screen.queryByRole("button", { name: /^View/ })).toBeNull();
  });

  it("Accept opens on the number and the date already recorded, with the file one click away", async () => {
    employeePapers.mockResolvedValue(papers({
      state: "TO_CHECK",
      items: [item({ status: "TO_CHECK", document_id: "d-9" })],
      to_check: [{ ...SENT, completes: true, document_number: "CNI-118", expires_on: "2031-05-01" }],
    }));
    reviewEmployeeDocument.mockResolvedValue(papers({ state: "COMPLETE" }));
    renderScreen(<EmployeePapersPanel employeeId="emp-1" canEdit docs={[FILE]} onChanged={() => {}} />);
    await userEvent.click(await screen.findByRole("button", { name: "Accept" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("button", { name: "View the File" })).toBeInTheDocument();
    expect(within(dialog).getByText("This paper was recorded without its file. Accepting completes it.")).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Document Number")).toHaveValue("CNI-118");
    await userEvent.click(within(dialog).getByRole("button", { name: "Accept" }));
    await waitFor(() =>
      expect(reviewEmployeeDocument).toHaveBeenCalledWith("emp-1", "d-9", { decision: "ACCEPT", document_number: "CNI-118", expires_on: "2031-05-01" }),
    );
  });

  it("a paper outside the list that lapses asks for its expiry too", async () => {
    employeePapers.mockResolvedValue(papers({ state: "TO_CHECK", items: [], to_check: [SENT] }));
    renderScreen(<EmployeePapersPanel employeeId="emp-1" canEdit docs={[FILE]} onChanged={() => {}} />);
    await userEvent.click(await screen.findByRole("button", { name: "Accept" }));
    expect(within(await screen.findByRole("dialog")).getByLabelText(/Expires On/)).toBeInTheDocument();
  });

  it("papers listed twice are merged in one click", async () => {
    employeePapers.mockResolvedValue(papers({ doubles: [{ document_type_id: "t-id", name: "National ID card (CNI) / Passport" }] }));
    mergeEmployeePapers.mockResolvedValue(papers());
    const onChanged = vi.fn();
    renderScreen(<EmployeePapersPanel employeeId="emp-1" canEdit docs={[FILE]} onChanged={onChanged} />);
    await userEvent.click(await screen.findByRole("button", { name: "Merge" }));
    await waitFor(() => expect(mergeEmployeePapers).toHaveBeenCalledWith("emp-1"));
    expect(onChanged).toHaveBeenCalled();
  });
});

/* EMP-11 (owner, 17/12/2026): one Add Document button, one checklist. */
describe("the Documents tab: one checklist, one Add Document", () => {
  const RIB: api.EmployeeDocument = {
    document_id: "d-rib",
    employee_id: "emp-1",
    document_type_code: "EMP_BANK_RIB",
    document_type_name: "Bank RIB",
  } as api.EmployeeDocument;

  beforeEach(() => {
    employeeDocumentTypes.mockResolvedValue([
      { document_type_id: "t-cnps", code: "EMP_CNPS", name: "CNPS registration" },
      { document_type_id: "t-id", code: "EMP_ID_CARD", name: "National ID card (CNI) / Passport" },
      { document_type_id: "t-rib", code: "EMP_BANK_RIB", name: "Bank RIB" },
      { document_type_id: "t-cv", code: "EMP_CV", name: "Curriculum vitae" },
    ]);
    addEmployeeDocument.mockResolvedValue({});
  });

  it("lists required and recommended papers with their status, and Add on the missing ones", async () => {
    employeePapers.mockResolvedValue(papers());
    renderScreen(<EmployeePapersPanel employeeId="emp-1" canEdit docs={[RIB]} onChanged={() => {}} />);
    const list = await screen.findByRole("list");
    const rib = within(list).getByText("Bank RIB").closest("li")!;
    expect(within(rib).getByText("Recommended")).toBeInTheDocument();
    expect(within(rib).getByText("On File")).toBeInTheDocument();
    expect(within(rib).queryByRole("button", { name: /Add/ })).toBeNull();
    const cv = within(list).getByText("Curriculum vitae").closest("li")!;
    expect(within(cv).getByText("Missing")).toBeInTheDocument();
    expect(within(cv).getByRole("button", { name: "Add Curriculum vitae" })).toBeInTheDocument();
    expect(within(list).getByRole("button", { name: "Add National ID card (CNI) / Passport" })).toBeInTheDocument();
  });

  it("starts the ID card with the number and dates the staff file already holds (PEO-40)", async () => {
    employeePapers.mockResolvedValue(papers());
    getEmployee.mockResolvedValue({ employee_id: "emp-1", id_document_number: "112233445", id_document_issued_on: "2021-03-02", id_document_expires_on: "2031-03-01" });
    renderScreen(<EmployeePapersPanel employeeId="emp-1" canEdit docs={[RIB]} onChanged={() => {}} />);
    await userEvent.click(await screen.findByRole("button", { name: "Add National ID card (CNI) / Passport" }));
    const panel = await screen.findByRole("dialog");
    await waitFor(() => expect(within(panel).getByLabelText("Number")).toHaveValue("112233445"));
    expect(within(panel).getByLabelText("Issued On")).toHaveValue("02/03/2021");
    expect(within(panel).getByLabelText("Expires On")).toHaveValue("01/03/2031");
  });

  it("a row's Add opens the side panel with that paper chosen and files it", async () => {
    employeePapers.mockResolvedValue(papers());
    const onChanged = vi.fn();
    renderScreen(<EmployeePapersPanel employeeId="emp-1" canEdit docs={[RIB]} onChanged={onChanged} />);
    await userEvent.click(await screen.findByRole("button", { name: "Add Curriculum vitae" }));
    const panel = await screen.findByRole("dialog", { name: "Add Curriculum vitae" });
    await userEvent.type(within(panel).getByLabelText("Number"), "CV-7");
    await userEvent.click(within(panel).getByRole("button", { name: "Add to File" }));
    await waitFor(() =>
      expect(addEmployeeDocument).toHaveBeenCalledWith(
        "emp-1",
        expect.objectContaining({ document_type_code: "EMP_CV", document_number: "CV-7", file_data_url: null }),
        undefined,
      ),
    );
    expect(onChanged).toHaveBeenCalled();
  });

  it("Add Document lists the missing required papers first, and the search narrows the list", async () => {
    employeePapers.mockResolvedValue(papers());
    renderScreen(<EmployeePapersPanel employeeId="emp-1" canEdit docs={[RIB]} onChanged={() => {}} />);
    await userEvent.click(await screen.findByRole("button", { name: "Add Document" }));
    const panel = await screen.findByRole("dialog", { name: "Add Document" });
    const types = await within(panel).findByRole("list", { name: "Document Types" });
    const rows = within(types).getAllByRole("button");
    expect(rows[0]).toHaveTextContent("National ID card (CNI) / Passport");
    expect(rows[0]).toHaveTextContent("Required");
    expect(rows[1]).not.toHaveTextContent("Required");

    await userEvent.type(within(panel).getByLabelText("Find a Document"), "cnps");
    expect(within(types).getAllByRole("button")).toHaveLength(1);
    await userEvent.click(within(types).getByRole("button", { name: /CNPS registration/ }));
    expect(await screen.findByRole("dialog", { name: "Add CNPS registration" })).toBeInTheDocument();
  });

  it("a role that cannot edit gets no Add buttons", async () => {
    employeePapers.mockResolvedValue(papers());
    renderScreen(<EmployeePapersPanel employeeId="emp-1" canEdit={false} docs={[]} onChanged={() => {}} />);
    expect(await screen.findByText("Curriculum vitae")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add Document" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Add / })).toBeNull();
  });
});
