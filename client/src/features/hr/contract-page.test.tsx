/**
 * The contract editor, assembled (14830): the details with where each value
 * comes from, the clauses opening into their own editor with Insert Field, the
 * page on the right, and the autosave reaching the server with column-backed
 * values in their columns.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "jest-axe";
import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/lib/pdfjs", async () => (await import("@/test/pdf-pages")).pdfjsMock(2));
vi.mock("@/app/auth/auth-context", async () => authContextMock());

const updateContract = vi.fn();
const setContractStatus = vi.fn(async (..._a: unknown[]) => ({}));
const deleteContract = vi.fn(async (..._a: unknown[]) => ({}));
const renewContract = vi.fn(async (..._a: unknown[]) => ({}) as unknown);
const updateEmployee = vi.fn(async (..._a: unknown[]) => ({}));
vi.mock("@/lib/hr-api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/hr-api")>("@/lib/hr-api");
  return {
    ...actual,
    updateContract: (...a: unknown[]) => {
      updateContract(...a);
      return Promise.resolve({});
    },
    setContractStatus: (...a: unknown[]) => setContractStatus(...a),
    deleteContract: (...a: unknown[]) => deleteContract(...a),
    renewContract: (...a: unknown[]) => renewContract(...a),
    updateEmployee: (...a: unknown[]) => updateEmployee(...a),
  };
});

import { Route, Routes, useLocation } from "react-router-dom";
import { ContractPage } from "./contract-page";
import { findSheet } from "@/test/pdf-pages";

const L = (en: string, fr = en) => ({ en, fr });
const catalog = [
  { key: "job_title", group: "position", type: "text", label: L("Job Title", "Poste"), column: "job_title", computed: false },
  { key: "employee_name", group: "employee", type: "text", label: L("Full Name"), column: null, computed: false },
  { key: "gross_salary", group: "pay", type: "money", label: L("Gross Monthly Salary"), column: "gross_salary", computed: false },
  { key: "term_length", group: "term", type: "text", label: L("Length of Term"), column: null, computed: true },
];
const fields = [
  { key: "job_title", raw: null, text: null, source: null, typed: false, editable: true, shown: true },
  { key: "employee_name", raw: "Awa Mbarga", text: "Awa Mbarga", source: "employee", typed: false, editable: true, shown: true },
  { key: "gross_salary", raw: 250000, text: "250,000 XAF", source: "contract", typed: false, editable: true, shown: true },
  { key: "term_length", raw: "12 months", text: "12 months", source: "computed", typed: false, editable: false, shown: true },
];
const clauses = [
  {
    key: "engagement",
    title: "Engagement",
    body: "The Employee is engaged as {job_title}.",
    enabled: true,
    statutory: true,
    custom: false,
    changed: false,
    applies: true,
    standard: { title: "Engagement", body: "The Employee is engaged as {job_title}." },
  },
  {
    key: "non_compete",
    title: "Non-Compete",
    body: "For {non_compete_months} months.",
    enabled: true,
    statutory: false,
    custom: false,
    changed: false,
    applies: false,
    standard: { title: "Non-Compete", body: "For {non_compete_months} months." },
  },
];

const workspace = {
  contract: {
    hr_contract_id: "c1",
    employee_id: "e1",
    employee_name: "Awa Mbarga",
    kind: "EMPLOYMENT",
    status: "DRAFT",
    gross_salary: 250000,
    salary_currency: "XAF",
    fields: {},
  },
  kind: "EMPLOYMENT",
  language: "en",
  layout: "contract",
  title: "Employment Contract",
  editable: true,
  frozen: false,
  legacy: false,
  fields,
  catalog,
  clauses,
  acceptance: "Read and approved.",
  standard_acceptance: "Read and approved.",
  review: [{ code: "MISSING_FIELD", message: "The job title is missing.", level: "error", field: "job_title" }],
  template_source: "standard",
  template_version: null,
};

const routes = {
  "/contracts/c1/workspace": workspace,
  "/contracts/c1/preview": {
    review: workspace.review,
    title: "Employment Contract",
    fields,
    applies: { engagement: true, non_compete: false },
  },
  "/contracts/c1/dossier": { chain: [], signatures: [] },
};

function Where() {
  const at = useLocation();
  return <p>{at.pathname + at.search}</p>;
}
/** The page beside the register it goes back to. */
const Screens = () => (
  <Routes>
    <Route path="/hr/contracts/:contractId" element={<ContractPage />} />
    <Route path="*" element={<Where />} />
  </Routes>
);
const open = (over: Record<string, unknown> = {}) =>
  renderScreen(<ContractPage />, { routes: { ...routes, ...over }, path: "/hr/contracts/c1", pattern: "/hr/contracts/:contractId" });
/** The same contract at another step. */
const at = (contract: Record<string, unknown>, rest: Record<string, unknown> = {}) => ({
  ...workspace,
  ...rest,
  editable: false,
  frozen: true,
  contract: { ...workspace.contract, ...contract },
});

describe("ContractPage", () => {
  beforeEach(() => updateContract.mockReset());

  it.each([
    ["DRAFT", "Draft"],
    ["ISSUED", "Issued"],
    ["SIGNED", "Signed"],
    ["ENDED", undefined],
  ])("%s: where it is on its road", async (status, step) => {
    open({ "/contracts/c1/workspace": at({ status }) });
    await screen.findByRole("heading", { level: 1, name: "Employment Contract" });
    expect(document.querySelector('[aria-current="step"]')?.textContent).toBe(step);
  });

  it("shows each value with where it came from, and the review blocks issuing", async () => {
    const { container } = open();
    expect(await screen.findByRole("heading", { level: 1, name: "Employment Contract" })).toBeInTheDocument();
    expect(await screen.findByText("Employee File")).toBeInTheDocument();
    expect(screen.getByText("Calculated")).toBeInTheDocument();
    expect(screen.getByText("Missing")).toBeInTheDocument();
    expect(screen.getByText("The job title is missing.")).toBeInTheDocument();
    // The contract's own pages, beside the editor.
    expect(await findSheet({ name: "Contract Preview, Page 2 of 2" })).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();
    // Opening is not a change: nothing is written back until something is typed.
    await new Promise((r) => setTimeout(r, 1100));
    expect(updateContract).not.toHaveBeenCalled();
  });

  it("names what is missing when Issue is pressed too early, and asks the server nothing", async () => {
    const user = userEvent.setup();
    setContractStatus.mockClear();
    open();
    await user.click(await screen.findByRole("button", { name: "Issue Contract" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The job title is missing.");
    await waitFor(() => expect(screen.getByRole("textbox", { name: /Job Title/ })).toHaveFocus());
    expect(setContractStatus).not.toHaveBeenCalled();
  });

  it("has one main button, the company's signature, and the rest behind the dots", async () => {
    const user = userEvent.setup();
    open({
      "/contracts/c1/workspace": at({ status: "ISSUED" }),
      "/contracts/c1/send-to-sign": { external_signing: true, addresses: [{ email: "a@example.test", where: ["WORK"] }] },
    });
    expect(await screen.findByRole("button", { name: "Sign for the Company" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "View" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Send for Signature" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Contract actions" }));
    expect(await screen.findByRole("menuitem", { name: "Send for Signature" })).toHaveAttribute("data-disabled");
    expect(screen.getAllByRole("menuitem").map((i) => i.textContent)).toEqual(["Send for Signature", "Mark Signed", "Print", "End Contract"]);
  });

  it("offers the renewal of a term that is over as the next step", async () => {
    open({ "/contracts/c1/workspace": at({ status: "SIGNED", end_on: "2026-01-31" }) });
    expect(await screen.findByRole("button", { name: "Renew" })).toBeInTheDocument();
  });

  it("saves a typed job title to its column, not to fields", async () => {
    const user = userEvent.setup();
    open();
    const row = (await screen.findByText("Job Title")).closest("[data-field]") as HTMLElement;
    await user.type(within(row).getByRole("textbox"), "Driver");
    await waitFor(() => expect(updateContract).toHaveBeenCalled(), { timeout: 3000 });
    const [id, body] = updateContract.mock.calls.at(-1) as [string, Record<string, unknown>];
    expect(id).toBe("c1");
    expect(body.job_title).toBe("Driver");
    expect(body.fields).toEqual({});
  });

  it("opens a clause into its editor, with Insert Field, and greys one that does not apply", async () => {
    const user = userEvent.setup();
    open();
    await user.click(await screen.findByRole("tab", { name: /Clauses/ }));
    expect(await screen.findByText("Does Not Apply")).toBeInTheDocument();
    expect(screen.getByText("Statutory")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Engagement/ }));
    expect(await screen.findByRole("button", { name: /Insert Field/ })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Engagement wording" })).toBeInTheDocument();
    // A statutory clause cannot be left out.
    expect(screen.getByRole("checkbox", { name: /Include in the Document/ })).toBeDisabled();
  });

  /* Empower QA, 22/12/2026 */
  it("hides the figures and the page from a role that does not see pay (PEO-07)", async () => {
    open({
      "/contracts/c1/workspace": at({ status: "SIGNED", gross_salary: null }, {
        pay_hidden: true,
        fields: fields.map((f) => (f.key === "gross_salary" ? { ...f, raw: null, text: null, hidden: true } : f)),
      }),
    });
    expect(await screen.findByRole("heading", { level: 1, name: "Employment Contract" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "View" })).toBeNull();
    expect(screen.queryByTitle("Contract Preview")).toBeNull();
    expect(screen.queryByText(/250,000/)).toBeNull();
  });

  it("puts Mark Signed beside the signed paper, and says how it was signed", async () => {
    const user = userEvent.setup();
    const { unmount } = open({ "/contracts/c1/workspace": at({ status: "ISSUED", pdf_vault_id: "v1" }) });
    await user.click(await screen.findByRole("tab", { name: "Signing" }));
    expect(await screen.findByRole("button", { name: "Mark Signed" })).toBeInTheDocument();
    expect(screen.getByText("Not signed yet.")).toBeInTheDocument();
    unmount();
    open({ "/contracts/c1/workspace": at({ status: "SIGNED", pdf_vault_id: "v1" }) });
    await user.click(await screen.findByRole("tab", { name: "Signing" }));
    expect(await screen.findByText("Signed on paper.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Mark Signed" })).not.toBeInTheDocument();
  });

  it("offers to bring the staff record's salary up to the one signed (PEO-16)", async () => {
    const user = userEvent.setup();
    open({
      "/contracts/c1/workspace": at({ status: "SIGNED" }),
      "/contracts/c1/dossier": {
        chain: [],
        signatures: [],
        salary_behind: { employee_id: "e1", on_contract: 300000, on_file: 250000, currency: "XAF", signed_on: "2026-12-20", effective_on: "2027-01-01" },
      },
    });
    await user.click(await screen.findByRole("button", { name: "Update the Salary" }));
    const ask = await screen.findByRole("dialog", { name: "Update the salary on the staff record?" });
    expect(ask.textContent).toMatch(/250,000 XAF to 300,000 XAF/);
    expect(updateEmployee).not.toHaveBeenCalled();
    await user.click(within(ask).getByRole("button", { name: "Update the Salary" }));
    await waitFor(() => expect(updateEmployee).toHaveBeenCalledWith("e1", { base_salary: 300000, salary_currency: "XAF" }));
  });

  it("deletes a draft after asking, and writes nothing back to it (PEO-10)", async () => {
    const user = userEvent.setup();
    open();
    await user.click(await screen.findByRole("button", { name: "Contract actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Delete Draft" }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Delete Draft" }));
    await waitFor(() => expect(deleteContract).toHaveBeenCalledWith("c1"));
    expect(updateContract).not.toHaveBeenCalled();
  });

  it.each([
    ["Mark Signed", "ISSUED", "Mark Awa Mbarga's contract as signed?", "Mark Signed", "SIGNED"],
    ["End Contract", "SIGNED", "End Awa Mbarga's contract?", "End Contract", "ENDED"],
  ])("%s asks first, and does nothing on Cancel (PEO-08)", async (item, status, question, yes, to) => {
    const user = userEvent.setup();
    setContractStatus.mockClear();
    open({ "/contracts/c1/workspace": at({ status }) });
    const press = async (answer: string) => {
      await user.click(await screen.findByRole("button", { name: "Contract actions" }));
      await user.click(await screen.findByRole("menuitem", { name: item }));
      await user.click(within(await screen.findByRole("dialog", { name: question })).getByRole("button", { name: answer }));
    };
    await press("Cancel");
    expect(setContractStatus).not.toHaveBeenCalled();
    await press(yes);
    await waitFor(() => expect(setContractStatus).toHaveBeenCalledWith("c1", to));
  });

  it("Renew asks first, and opens the renewal that is already there (PEO-09)", async () => {
    const user = userEvent.setup();
    renewContract.mockResolvedValue({ hr_contract_id: "c2", already_renewed: true });
    renderScreen(<Screens />, {
      routes: { ...routes, "/contracts/c1/workspace": at({ status: "SIGNED", end_on: "2099-12-31" }), "/contracts/c2/workspace": at({ hr_contract_id: "c2" }) },
      path: "/hr/contracts/c1",
    });
    await user.click(await screen.findByRole("button", { name: "Contract actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Renew" }));
    expect(renewContract).not.toHaveBeenCalled();
    await user.click(await screen.findByRole("button", { name: "Create the Renewal" }));
    await waitFor(() => expect(renewContract).toHaveBeenCalledWith("c1", {}));
    expect(await screen.findByText(/already has a renewal/)).toBeInTheDocument();
  });

  it("offers no Renew on a permanent contract", async () => {
    const user = userEvent.setup();
    open({ "/contracts/c1/workspace": at({ status: "SIGNED", end_on: null }) });
    await user.click(await screen.findByRole("button", { name: "Contract actions" }));
    expect(await screen.findByRole("menuitem", { name: "End Contract" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Renew" })).toBeNull();
  });

  it("goes back to the register once the draft is deleted, and when it was gone already (PPL-17)", async () => {
    const { ApiError } = await import("@/lib/api-client");
    for (const answer of [async () => ({}), async () => Promise.reject(new ApiError("NOT_FOUND", "Contract not found", 404))]) {
      const user = userEvent.setup();
      deleteContract.mockImplementationOnce(answer as never);
      const { unmount } = renderScreen(<Screens />, { routes, path: "/hr/contracts/c1" });
      await user.click(await screen.findByRole("button", { name: "Contract actions" }));
      await user.click(await screen.findByRole("menuitem", { name: "Delete Draft" }));
      await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Delete Draft" }));
      expect(await screen.findByText("/hr/employees?view=contracts")).toBeInTheDocument();
      unmount();
    }
  });

  it("names the empty box when Issue is refused, and puts the cursor in it (PPL-18)", async () => {
    const { ApiError } = await import("@/lib/api-client");
    const user = userEvent.setup();
    setContractStatus.mockRejectedValueOnce(
      new ApiError("CONTRACT_INCOMPLETE", "This contract cannot be issued yet: Job Title is empty.", 422, {
        review: [{ level: "error", code: "missing_field", message: "Job Title is empty.", field: "job_title" }],
      } as never),
    );
    // The page was read before the box was emptied elsewhere: nothing on it stops the press.
    open({ "/contracts/c1/workspace": { ...workspace, review: [] }, "/contracts/c1/preview": { ...routes["/contracts/c1/preview"], review: [] } });
    await user.click(await screen.findByRole("tab", { name: /Clauses/ }));
    await user.click(screen.getByRole("button", { name: "Issue Contract" }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Issue Contract" }));
    const said = await screen.findByRole("alert");
    expect(said).toHaveTextContent("Job Title is empty.");
    const box = await screen.findByRole("textbox", { name: /Job Title/ });
    await waitFor(() => expect(box).toHaveFocus());
    expect(screen.getByText("Fill this in to issue the contract")).toBeInTheDocument();
    // And again from the words, after looking elsewhere.
    await user.click(screen.getByRole("tab", { name: /Clauses/ }));
    await user.click(within(said).getByRole("button", { name: "Go to the Box" }));
    await waitFor(() => expect(screen.getByRole("textbox", { name: /Job Title/ })).toHaveFocus());
  });

  it("opens on the box a refusal in the register sent the reader to (PPL-18)", async () => {
    renderScreen(<ContractPage />, { routes, path: "/hr/contracts/c1?field=job_title", pattern: "/hr/contracts/:contractId" });
    await waitFor(() => expect(screen.getByRole("textbox", { name: /Job Title/ })).toHaveFocus());
  });

  it("says everything you still need to sign for the company before you press it, all at once (SIG-32)", async () => {
    const issued = at({ status: "ISSUED", entity_id: "e-1" });
    const options = (over: Record<string, unknown>) => ({
      "/contracts/c1/workspace": issued,
      "/contracts/c1/send-to-sign": { external_signing: false, addresses: [] },
      "/my-signature/apply-options": { has_signature: true, has_name_stamp: false, seals: [{ entity_id: "e-1", legal_name: "Example Company" }], defaults: {}, ...over },
    });
    const noSignature = "Set up your signature.";
    const noSeal = "Ask an administrator to give you the company seal: this contract carries it.";

    const nothing = open(options({ has_signature: false, seals: [{ entity_id: "e-2", legal_name: "Another Company" }] }));
    expect(await screen.findByText(noSignature)).toBeInTheDocument();
    expect(screen.getByText(noSeal)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open My Signature" })).toBeInTheDocument();
    // Not the main button any more: it waits behind the three dots, as Send for Signature does before its turn.
    expect(screen.queryByRole("button", { name: "Sign for the Company" })).toBeNull();
    await userEvent.setup().click(screen.getByRole("button", { name: "Contract actions" }));
    expect(await screen.findByRole("menuitem", { name: "Sign for the Company" })).toHaveAttribute("data-disabled");
    nothing.unmount();

    const ready = open(options({}));
    await waitFor(() => expect(screen.getByRole("button", { name: "Sign for the Company" })).toBeEnabled());
    expect(screen.queryByText(noSignature)).toBeNull();
    expect(screen.queryByText(noSeal)).toBeNull();
    ready.unmount();

    // Not read, nothing said: the press still asks, and the server still answers.
    open({ ...options({}), "/my-signature/apply-options": undefined as never });
    expect(await screen.findByRole("button", { name: "Sign for the Company" })).toBeEnabled();
  });

  it("does not offer the emailed link where the company has it switched off (PEO-13)", async () => {
    open({
      "/contracts/c1/workspace": at({ status: "ISSUED" }),
      "/contracts/c1/send-to-sign": { external_signing: false, addresses: [{ email: "a@example.test", where: ["WORK"] }] },
    });
    expect(await screen.findByRole("button", { name: "Sign for the Company" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Send for Signature" })).toBeNull();
  });
});
