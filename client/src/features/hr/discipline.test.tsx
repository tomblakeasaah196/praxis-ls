/**
 * Discipline as one tab (tracker I-07, 4 Dec 2026): the query, the employee's
 * answer and the sanction in one place, and the old Queries and Sanctions
 * addresses landing on it.
 */
import { describe, it, expect, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { apiClientMock, renderScreen } from "@/test/screen-harness";
import { DisciplinePage } from "./discipline";
import { sectionsOf } from "@/app/layout/areas";

vi.mock("@/lib/api-client", async () => apiClientMock());

const ROUTES = {
  "/hr/discipline/summary": {
    TO_DECIDE: 1, OVERDUE: 0, AWAITING_APPROVAL: 1, AWAITING_ANSWER: 0,
    SANCTIONED: 1, LIFTED: 0, CLOSED: 0, REJECTED: 0,
  },
  "/hr/discipline": [
    {
      kind: "QUERY", case_id: "q1", hr_query_id: "q1", hr_sanction_id: null,
      employee_id: "e1", employee_name: "Ngo Marie", title: "Late arrivals",
      severity: "WARNING", due_at: "2026-12-06T09:00:00Z", stage: "TO_DECIDE", created_at: "2026-12-04",
    },
    {
      kind: "SANCTION", case_id: "s9", hr_query_id: null, hr_sanction_id: "s9",
      employee_id: "e2", employee_name: "Paul Atangana", title: "Damaged forklift",
      sanction_type: "FINE", sanction_status: "ACTIVE", stage: "SANCTIONED", created_at: "2026-06-01",
    },
  ],
  "/hr/queries/q1": {
    hr_query_id: "q1", employee_id: "e1", employee_name: "Ngo Marie",
    subject: "Late arrivals", body: "You arrived at 09:40 three times.", severity: "WARNING",
    status: "RESPONDED", response: "The ferry was cancelled.", responded_at: "2026-12-05T08:00:00Z",
    due_at: "2026-12-06T09:00:00Z", created_at: "2026-12-04", sanctions: [],
  },
  "/hr/sanctions/s2": {
    hr_sanction_id: "s2", employee_id: "e1", employee_name: "Ngo Marie", hr_query_id: "q7",
    type: "SUSPENSION", status: "PENDING_APPROVAL", reason: "Absent without leave",
    effective_date: "2026-12-08", end_date: "2026-12-10",
    query_subject: "Absent Friday", query_body: "Explain.", query_response: null,
  },
};

function open(path = "/hr/discipline") {
  renderScreen(<DisciplinePage />, { routes: ROUTES, path });
  return userEvent.setup();
}

describe("Discipline", () => {
  it("lists queries and sanctions together, what needs HR first", async () => {
    open();
    // DataList draws the table and the phone cards, so each row appears twice.
    expect((await screen.findAllByText("Ngo Marie")).length).toBeGreaterThan(0);
    expect(screen.getAllByText("Paul Atangana").length).toBeGreaterThan(0);
    // An old fine on file still reads, under its own name.
    expect(screen.getAllByText(/Sanction: Fine/).length).toBeGreaterThan(0);
    expect(screen.getAllByText("To Decide").length).toBeGreaterThan(0);
  });

  it("opens the case with the employee's answer, and sanctions from it", async () => {
    const user = open();
    await user.click((await screen.findAllByText("Ngo Marie"))[0]);
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText("The ferry was cancelled.")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Close Without Sanction" })).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "Sanction" }));
    const form = await screen.findByRole("dialog", { name: "Record Sanction" });
    // The employee and the reason come from the query: nothing to pick again.
    expect(within(form).getByDisplayValue("Ngo Marie")).toBeDisabled();
    expect(within(form).getByDisplayValue("Late arrivals")).toBeInTheDocument();
    // Five types, no fine.
    const options = within(form).getAllByRole("option").map((o) => o.textContent);
    expect(options).toEqual(["Warning", "Reprimand", "Suspension", "Demotion", "Dismissal"]);
  });

  it("shows the decision in the case as soon as the sanction is recorded", async () => {
    // Found on SmartLS TEST, 4 Dec 2026: the case re-opened from a cached copy
    // and still said "To Decide" after the sanction was saved.
    // Real-shaped ids: the shared schema refuses a sanction whose employee or
    // query id is not a UUID, as the API does.
    const Q = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
    const E = "3fa85f64-5717-4562-b3fc-2c963f66afa6";
    const detail = { ...(ROUTES["/hr/queries/q1"] as object), hr_query_id: Q, employee_id: E };
    const routes = {
      ...ROUTES,
      [`/hr/queries/${Q}`]: detail,
      "/hr/sanctions": { hr_sanction_id: "s5" },
    } as Record<string, unknown>;
    renderScreen(<DisciplinePage />, { routes, path: `/hr/discipline?query=${Q}` });
    const user = userEvent.setup();
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByText("The ferry was cancelled.");
    await user.click(within(dialog).getByRole("button", { name: "Sanction" }));
    const form = await screen.findByRole("dialog", { name: "Record Sanction" });

    // What the server now says about the query, once the sanction is saved.
    routes[`/hr/queries/${Q}`] = {
      ...detail,
      status: "CLOSED",
      sanctions: [{ hr_sanction_id: "s5", type: "WARNING", status: "ACTIVE", reason: "Late arrivals", effective_date: "2026-12-04" }],
    };
    await user.click(within(form).getByRole("button", { name: "Record Sanction" }));

    const reopened = await screen.findByRole("dialog", { name: "Ngo Marie" });
    expect(await within(reopened).findByText("In Effect")).toBeInTheDocument();
    expect(within(reopened).queryByRole("button", { name: "Sanction" })).toBeNull();
  });

  it("re-reads the case and the counts on every open, not from the 30-second cache", () => {
    // The harness's query client has staleTime 0, so the flow above cannot
    // show the cached copy the app's client (staleTime 30 s) served on TEST.
    // This pins the option that fixes it, on both reads.
    const here = dirname(fileURLToPath(import.meta.url));
    const src = readFileSync(resolve(here, "discipline.tsx"), "utf8");
    expect(src).toMatch(/`\/hr\/sanctions\/\$\{id\}`\),\s*\[kind, id\],\s*\{ fresh: true \}/);
    expect(src).toMatch(/tenant\("\/hr\/discipline\/summary"\), \[\], \{ fresh: true \}/);
  });

  it("opens a waiting suspension from a bell, with Approve and Decline", async () => {
    open("/hr/discipline?sanction=s2");
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText("Absent without leave")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Approve" })).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Decline" })).toBeInTheDocument();
    expect(within(dialog).getAllByText("Awaiting Approval").length).toBeGreaterThan(0);
  });
});

describe("one tab where there were two", () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const APP = readFileSync(resolve(here, "../../app/app.tsx"), "utf8");

  it("Empower has Discipline and no longer Queries or Sanctions", () => {
    const keys = sectionsOf("/hr").map((s) => s.key);
    expect(keys).toContain("discipline");
    expect(keys).not.toContain("queries");
    expect(keys).not.toContain("sanctions");
  });

  it.each(["queries", "sanctions"])("/hr/%s still lands, query string kept", (old) => {
    expect(APP).toContain(`<Route path="hr/${old}" element={<KeepQueryRedirect to="/hr/discipline" />} />`);
    // Before the hub's `:section`, or the old key would render an empty tab.
    expect(APP.indexOf(`path="hr/${old}"`)).toBeLessThan(APP.indexOf(`path="hr/:section"`));
  });
});
