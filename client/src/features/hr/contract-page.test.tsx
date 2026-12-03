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
vi.mock("@/app/auth/auth-context", async () => authContextMock());

const updateContract = vi.fn();
vi.mock("@/lib/hr-api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/hr-api")>("@/lib/hr-api");
  return {
    ...actual,
    updateContract: (...a: unknown[]) => {
      updateContract(...a);
      return Promise.resolve({});
    },
  };
});

import { ContractPage } from "./contract-page";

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
    html: "<!doctype html><html><body><p>Contract</p></body></html>",
    review: workspace.review,
    title: "Employment Contract",
    fields,
    applies: { engagement: true, non_compete: false },
  },
  "/contracts/c1/dossier": { chain: [], signatures: [] },
};

const open = () =>
  renderScreen(<ContractPage />, { routes, path: "/hr/contracts/c1", pattern: "/hr/contracts/:contractId" });

describe("ContractPage", () => {
  beforeEach(() => updateContract.mockReset());

  it("shows each value with where it came from, and the review blocks issuing", async () => {
    const { container } = open();
    expect(await screen.findByRole("heading", { level: 1, name: "Employment Contract" })).toBeInTheDocument();
    expect(await screen.findByText("Employee File")).toBeInTheDocument();
    expect(screen.getByText("Calculated")).toBeInTheDocument();
    expect(screen.getByText("Missing")).toBeInTheDocument();
    expect(screen.getByText("The job title is missing.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Issue Contract/ })).toBeDisabled();
    expect(await screen.findByTitle("Contract Preview")).toBeInTheDocument();
    // The page inside the frame is the server's document, checked with the
    // PDF; this scan is the editor around it.
    expect(await axe(container, { iframes: false })).toHaveNoViolations();
    // Opening is not a change: nothing is written back until something is typed.
    await new Promise((r) => setTimeout(r, 1100));
    expect(updateContract).not.toHaveBeenCalled();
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
});
