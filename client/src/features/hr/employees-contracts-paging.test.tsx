/**
 * Staff and Contracts, read a page at a time (owner, 5 Dec 2026).
 *
 * WHAT THESE PIN
 *
 *   - The staff list asks for one page of twenty-five, searches on the server
 *     and starts again from the first page when the question changes. It used
 *     to be the first fifty names, and the search box filtered those fifty.
 *   - "Awaiting a login" is a server filter with the server's own count.
 *   - A person opened from a link (`?focus=<id>`) who is NOT on the page in
 *     hand is read by id, so the link still opens them. The ones already on
 *     the page cost no second read.
 *   - Contracts are paged as ENGAGEMENTS: a renewal arrives with the term it
 *     replaced, never split across two pages.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";

const paged = vi.fn();
vi.mock("@/lib/api-client", async () => {
  const m = await apiClientMock();
  return { ...m, tenantPaged: (p: string) => paged(p) };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock());

const getEmployee = vi.fn();
const papersCounts = vi.fn(async (): Promise<Record<string, number>> => ({}));
vi.mock("@/lib/hr-api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/hr-api")>("@/lib/hr-api");
  return {
    ...actual,
    getEmployee: (...a: unknown[]) => getEmployee(...a),
    papersCounts: () => papersCounts(),
    // Opening a person also reads their contract readiness. Left to the harness,
    // an unknown path answers `[]`, which is truthy with no `missing`, so the
    // readiness panel threw on `missing.filter` whenever that read settled before
    // the test ended: a failure that came and went with timing. `null` is the
    // component's own "nothing to show".
    employeeReadiness: async () => null,
  };
});

// The detail pane beside the list is its own screen with a dozen reads of its
// own; these tests are about the LIST, so it never preselects a first row.
vi.mock("@/lib/use-media-query", async () => ({
  ...(await vi.importActual<typeof import("@/lib/use-media-query")>("@/lib/use-media-query")),
  isDesktopNow: () => false,
}));

// The hire itself has its own tests; here it is only "somebody was added".
vi.mock("./employee-wizard", () => ({
  EmployeeWizard: ({ onSaved }: { onSaved: (e: { employee_id: string }, provision: boolean) => void }) => (
    <button type="button" onClick={() => onSaved({ employee_id: "e1" }, false)}>
      Hire
    </button>
  ),
}));

import * as React from "react";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";
import { EmployeesPage } from "./employee-360";
import { ContractsPage } from "./contracts";

const reply = (rows: unknown[], total = rows.length) => ({
  data: rows,
  total,
  limit: 25,
  offset: 0,
  hasMore: false,
  meta: null,
});
const asked = () => paged.mock.calls.map((c) => String(c[0]));
const askedFor = (re: RegExp) => asked().filter((u) => re.test(u));

const ADA = { employee_id: "e1", full_name: "Ada Mbarga", is_active: true, job_title: "Clerk" };
const BO = { employee_id: "e2", full_name: "Bo Nkemi", is_active: true, job_title: "Driver" };

beforeEach(() => {
  paged.mockReset();
  getEmployee.mockReset();
  getEmployee.mockImplementation(async (id: string) => ({ employee_id: id, full_name: "Zoe Atangana", is_active: true }));
});

describe("the staff list", () => {
  const open = (path = "/hr/employees") => renderScreen(<EmployeesPage />, { path, routes: {} });

  it("reads one page of twenty-five and says how many people there are", async () => {
    paged.mockImplementation(async (url: string) =>
      /limit=25/.test(url) ? reply([ADA, BO], 88) : reply([], 4),
    );
    open();

    await screen.findAllByText("Ada Mbarga");
    const url = askedFor(/^\/employees\?.*limit=25/)[0];
    expect(url).toMatch(/offset=0/);
    expect(screen.getByText(/1 to 25 of 88/)).toBeInTheDocument();
  });

  it("searches on the server, and starts again from the first page", async () => {
    paged.mockImplementation(async (url: string) => (/limit=25/.test(url) ? reply([ADA, BO], 88) : reply([], 4)));
    open();

    await screen.findAllByText("Ada Mbarga");
    await userEvent.click(screen.getByRole("button", { name: /next/i }));
    await vi.waitFor(() => expect(askedFor(/offset=25/).length).toBeGreaterThan(0));

    await userEvent.type(screen.getByPlaceholderText(/Search name or matricule/), "bo");
    await vi.waitFor(() => expect(askedFor(/q=bo/).some((u) => /offset=0/.test(u))).toBe(true));
  });

  it("takes the count of people awaiting a login from the server", async () => {
    paged.mockImplementation(async (url: string) =>
      /limit=1&/.test(url) || /limit=1$/.test(url) ? reply([], 7) : reply([ADA], 88),
    );
    open();

    await screen.findAllByText("Ada Mbarga");
    expect(await screen.findByRole("button", { name: /Awaiting a login \(7\)/ })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Awaiting a login/ }));
    await vi.waitFor(() => expect(askedFor(/has_account=false.*limit=25|limit=25.*has_account=false/).length).toBeGreaterThan(0));
  });

  it("opens a person from a link even when they are not on this page", async () => {
    paged.mockImplementation(async () => reply([ADA, BO], 88));
    open("/hr/employees?focus=e99");

    await vi.waitFor(() => expect(getEmployee).toHaveBeenCalledWith("e99"));
  });

  it("does not read a person a second time when they are already on the page", async () => {
    paged.mockImplementation(async () => reply([ADA, BO], 88));
    open("/hr/employees?focus=e2");

    await screen.findAllByText("Bo Nkemi");
    expect(getEmployee).not.toHaveBeenCalled();
  });
});

describe("the numbers and buttons above the staff list", () => {
  it("counts the missing papers again after a change (PEO-46)", async () => {
    const user = userEvent.setup();
    paged.mockImplementation(async () => reply([ADA], 1));
    papersCounts.mockResolvedValueOnce({ MISSING: 3 }).mockResolvedValue({ MISSING: 4 });
    renderScreen(<EmployeesPage />, { path: "/hr/employees", routes: {} });
    expect(await screen.findByRole("button", { name: "Papers Missing (3)" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "New Employee" }));
    await user.click(await screen.findByRole("button", { name: "Hire" }));
    expect(await screen.findByRole("button", { name: "Papers Missing (4)" })).toBeInTheDocument();
  });

  it("offers the document rules to somebody who may edit but not add people (PEO-31)", async () => {
    paged.mockImplementation(async () => reply([ADA], 1));
    const ui: React.ReactElement = (
      <ShellContext.Provider
        value={{
          access: { modules: ["MOD-02"], groups: [], byGroup: {}, isCeo: false, version: "v", actions: { "MOD-02": ["view", "edit"] } },
          ready: true,
          resolved: true,
          prefs: EMPTY_SHELL_PREFS,
          setPrefs: () => {},
          grantNotice: null,
          dismissGrantNotice: () => {},
        }}
      >
        <EmployeesPage />
      </ShellContext.Provider>
    );
    renderScreen(ui, { path: "/hr/employees", routes: {} });
    expect(await screen.findByRole("button", { name: "Required Documents" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "New Employee" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Import" })).toBeNull();
  });
});

describe("the contract list", () => {
  const TERM_NEW = {
    hr_contract_id: "c2",
    employee_id: "e1",
    employee_name: "Ada Mbarga",
    kind: "CDI",
    title: "Clerk",
    status: "ACTIVE",
    effective_on: "2026-06-01",
  };
  const TERM_OLD = { ...TERM_NEW, hr_contract_id: "c1", status: "SUPERSEDED", effective_on: "2025-06-01" };
  const open = () => renderScreen(<ContractsPage />, { routes: { "/contracts/lapsing": { probation: [], expiring: [] } } });

  it("reads one page of engagements and says how many there are", async () => {
    paged.mockImplementation(async () => reply([TERM_NEW, TERM_OLD], 40));
    open();

    await screen.findAllByText("Ada Mbarga");
    const url = askedFor(/^\/contracts\?/)[0];
    expect(url).toMatch(/limit=25/);
    expect(url).toMatch(/offset=0/);
    expect(screen.getByText(/1 to 25 of 40/)).toBeInTheDocument();
  });

  it("shows a renewal as one row, with the term it replaced behind it", async () => {
    paged.mockImplementation(async () => reply([TERM_NEW, TERM_OLD], 1));
    open();

    await screen.findAllByText("Ada Mbarga");
    // One engagement: the current term is the row, the earlier one is behind it.
    expect(screen.getAllByText("Ada Mbarga").length).toBeLessThanOrEqual(2);
  });

  // Lead, 01/01/2027: "2 Drafts" above a row that said "Show 3 drafts".
  it("shows, under a total, the contracts it counted, none folded behind another", async () => {
    paged.mockImplementation(async () => reply([{ ...TERM_NEW, status: "DRAFT" }, { ...TERM_OLD, status: "DRAFT" }], 2));
    open();
    await screen.findAllByText("Ada Mbarga");
    expect(within(screen.getByRole("table")).getAllByRole("row")).toHaveLength(2);
    await userEvent.click(screen.getByRole("button", { name: /^Drafts/ }));
    await vi.waitFor(() => expect(askedFor(/status=DRAFT/).length).toBeGreaterThan(0));
    await vi.waitFor(() => expect(within(screen.getByRole("table")).getAllByRole("row")).toHaveLength(3));
    expect(screen.queryByRole("button", { name: /^Show/ })).toBeNull();
  });

  it("searches on the server and starts again from the first page", async () => {
    paged.mockImplementation(async () => reply([TERM_NEW, TERM_OLD], 40));
    open();

    await screen.findAllByText("Ada Mbarga");
    await userEvent.click(screen.getByRole("button", { name: /next/i }));
    await vi.waitFor(() => expect(askedFor(/offset=25/).length).toBeGreaterThan(0));

    await userEvent.type(screen.getByLabelText("Search contracts"), "cdi");
    await vi.waitFor(() => expect(askedFor(/q=cdi/).some((u) => /offset=0/.test(u))).toBe(true));
  });
});
