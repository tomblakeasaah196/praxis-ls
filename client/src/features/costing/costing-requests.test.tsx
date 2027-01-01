/**
 * The Costing Requests queue (CST-04, CST-05): opening a request shows what
 * Sales chose in the form and the papers on the client's request.
 *
 * The queue used to print the client's own first weight and route beside a
 * request Sales had corrected in the form, and said nothing of the documents.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, waitFor, within, fireEvent } from "@testing-library/react";
import { axe } from "jest-axe";
import { useLocation } from "react-router-dom";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";
import { authContextMock, renderScreen } from "@/test/screen-harness";

const paged = vi.fn();
const answers: { current: Record<string, unknown> } = { current: {} };
vi.mock("@/lib/api-client", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api-client")>("@/lib/api-client");
  return {
    ...actual,
    tenant: async (path: string) => answers.current[path.split("?")[0]] ?? [],
    tenantPaged: (...a: unknown[]) => paged(...a),
  };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock());
const preview = vi.fn();
vi.mock("@/lib/vault-file", async () => ({
  ...(await vi.importActual<typeof import("@/lib/vault-file")>("@/lib/vault-file")),
  fetchVaultPreview: (...a: unknown[]) => {
    preview(...a);
    return Promise.resolve({ kind: "download", reason: "type" });
  },
}));

import { CostingRequestsPage } from "./costing-requests";

const ROW = {
  costing_request_id: "cr1", quote_request_id: "q1", lead_id: "l1", status: "OPEN", note: "Quote by Friday", due_at: "2099-01-05T16:00:00Z",
  requested_by: "u1", requested_by_name: "Ama", assigned_to: null, watchers: [{ user_id: "u2", name: "Ben" }], public_ref: "SQ-1",
  company_name: "Acme", service_name_en: "Sea Freight Import", origin_location: "Ningbo", destination_location: "Kribi",
  estimated_weight: 900, package_count: 4, created_at: "2099-01-01T09:00:00Z",
};
const FULL = {
  ...ROW,
  file: {
    facts: [
      { key: "pol", fact: "origin", label: "Port of loading", value: "Shanghai", data_type: "GEO_PLACE" },
      { key: "gross_weight", fact: "weight", label: "Gross weight", value: "12500 kg", data_type: "NUMBER" },
      { key: "ready", fact: null, label: "Cargo ready", value: "2099-01-20", data_type: "DATE" },
    ],
    covers: ["origin", "weight"],
  },
  documents: [{ doc_id: "d1", name: "packing-list.pdf", kind: "PRIMARY", document_kind: null, created_at: "2099-01-01T09:00:00Z" }],
};
const open = () => renderScreen(<CostingRequestsPage />, { path: "/costing/requests?focus=cr1" });

beforeEach(() => {
  preview.mockClear();
  paged.mockResolvedValue({ data: [ROW], total: 1, meta: {} });
  answers.current = { "/costing-requests/cr1": FULL, "/costing-requests/officers": [] };
});

describe("a costing request, opened from the queue", () => {
  it("shows what Sales chose, not the client's older facts, and keeps the facts only the request has", async () => {
    open();
    const sheet = await screen.findByRole("dialog");
    expect(await within(sheet).findByText("12500 kg")).toBeInTheDocument();
    // Where it goes is on the request alone; the route is one line all the same.
    expect(within(sheet).getByText("Shanghai → Kribi")).toBeInTheDocument();
    expect(within(sheet).queryByText(/900/)).toBeNull();
    expect(within(sheet).queryByText(/Ningbo/)).toBeNull();
    // Only the request says how many packages there are.
    expect(within(sheet).getByText("4")).toBeInTheDocument();
    // A date reads day first, never as it is stored.
    expect(within(sheet).queryByText("2099-01-20")).toBeNull();
    expect(within(sheet).getByText("Ben")).toBeInTheDocument();
  });

  it("opens the papers through the queue, not through the vault Operations cannot read", async () => {
    open();
    fireEvent.click(await screen.findByRole("button", { name: "packing-list.pdf" }));
    await waitFor(() => expect(preview).toHaveBeenCalledWith("d1", "/api/tenant/costing-requests/cr1/documents/d1"));
  });

  it("says so when the client's request has no document", async () => {
    answers.current["/costing-requests/cr1"] = { ...FULL, documents: [] };
    open();
    expect(await screen.findByText("No document on the client's request.")).toBeInTheDocument();
  });

  it("has no accessibility fault", async () => {
    open();
    const sheet = await screen.findByRole("dialog");
    await within(sheet).findByText("12500 kg");
    expect(await axe(sheet)).toHaveNoViolations();
  });
});

/** D9 (meeting of 31/12/2026): the row opens what is being priced; one button, while nobody has started. */
describe("the list of costing requests", () => {
  const STARTED = { ...ROW, costing_request_id: "cr2", company_name: "Baobab", status: "IN_PROGRESS", costing_id: "c-2", costing_doc_number: null };
  const PRICED = { ...ROW, costing_request_id: "cr3", company_name: "Cedar", status: "DONE", costing_id: "c-3", costing_doc_number: "CST-2026-0003" };
  function Where() {
    const at = useLocation();
    return <output data-testid="at">{at.pathname + at.search}</output>;
  }
  const list = (actions = ["view", "create"]) =>
    renderScreen(
      <ShellContext.Provider
        value={{
          access: { modules: ["MOD-46"], groups: [], byGroup: {}, isCeo: false, version: "v", actions: { "MOD-46": actions } },
          ready: true, resolved: true, prefs: EMPTY_SHELL_PREFS, setPrefs: () => {}, grantNotice: null, dismissGrantNotice: () => {},
        }}
      >
        <CostingRequestsPage />
        <Where />
      </ShellContext.Provider>,
      { path: "/costing/requests" },
    );
  /** The list draws each row twice, in its table and as a phone card: the table's is taken. */
  const row = async (name: string) => (await screen.findAllByText(name)).map((e) => e.closest("tr")).find(Boolean)!;

  beforeEach(() => paged.mockResolvedValue({ data: [ROW, STARTED, PRICED], total: 3, meta: {} }));

  it.each([["Baobab", "/costing/costing/c-2"], ["Cedar", "/costing/costing/c-3"], ["Acme", "/costing/requests?focus=cr1"]])("a click on %s opens %s", async (name, to) => {
    list();
    fireEvent.click(await row(name));
    await waitFor(() => expect(screen.getByTestId("at")).toHaveTextContent(to));
  });

  it("offers Start Pricing alone, and only while nobody has started", async () => {
    list();
    expect(within(await row("Acme")).getByRole("button", { name: "Start Pricing" })).toBeVisible();
    for (const name of ["Baobab", "Cedar"]) expect(within(await row(name)).queryByRole("button", { name: /Pricing|Open/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Open Costing" })).toBeNull();
  });

  it("offers nothing to whoever only reads", async () => {
    list(["view"]);
    await row("Acme");
    expect(screen.queryByRole("button", { name: "Start Pricing" })).toBeNull();
  });

  it("the request itself, opened by an alert, leads to its costing", async () => {
    answers.current["/costing-requests/cr2"] = { ...FULL, ...STARTED };
    renderScreen(<><CostingRequestsPage /><Where /></>, { path: "/costing/requests?focus=cr2" });
    fireEvent.click(await within(await screen.findByRole("dialog")).findByRole("button", { name: "Open Costing" }));
    await waitFor(() => expect(screen.getByTestId("at")).toHaveTextContent("/costing/costing/c-2"));
  });
});
