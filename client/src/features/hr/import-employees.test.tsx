/**
 * Import Employees: the preview is what HR decides on, so it is what this
 * pins. An update shows the ONE field that moves with its old and new value,
 * an ambiguous name asks who it is instead of guessing, and the page is
 * axe-clean in the state people actually spend time in (the preview).
 */
import { describe, it, expect, vi } from "vitest";
import { screen, fireEvent, waitFor } from "@testing-library/react";
import { choose } from "@/test/choose";
import { axe } from "jest-axe";
import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { ImportEmployeesPage } from "./import-employees";
import type { EmployeeImportPreview } from "@/lib/hr-api";

const PREVIEW: EmployeeImportPreview = {
  summary: { total: 3, create: 1, update: 1, unchanged: 0, review: 1, skip: 0, blocked: 0, fields_changed: 1 },
  unknown_headers: [],
  rows: [
    {
      row: 2, action: "update", employee_id: "e-2", staff_no: "SLAS-002", full_name: "TCHEUGOUE NANA Luc Marcel",
      changes: [{ key: "cnps_number", column: "CNPS number", before: "111", after: "222" }],
      errors: [], warnings: [], candidates: [],
    },
    {
      row: 3, action: "create", employee_id: null, staff_no: null, full_name: "Mbarga Paul",
      changes: [{ key: "full_name", column: "Full name", before: null, after: "Mbarga Paul" }],
      errors: [], warnings: ["Loaded as not contract-ready. Missing: Civility"], candidates: [],
    },
    {
      row: 4, action: "review", employee_id: null, staff_no: null, full_name: "Joel Efala",
      changes: [], errors: [], warnings: ["2 employees on file are called Joel Efala. Add the Matricule, or pick one"],
      candidates: [
        { employee_id: "e-3", staff_no: "SLAS-003", full_name: "Joel Efala", job_title: "Operations Officer", date_of_birth: null },
        { employee_id: "e-9", staff_no: "SLAS-009", full_name: "Joel Efala", job_title: "Driver", date_of_birth: null },
      ],
    },
  ],
};

async function uploadFile(routes: Record<string, unknown> = {}) {
  const view = renderScreen(<ImportEmployeesPage />, {
    routes: { "/employees/import/preview": PREVIEW, ...routes },
  });
  const input = view.container.querySelector('input[type="file"]') as HTMLInputElement;
  const file = new File(["PK"], "staff.xlsx", {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  fireEvent.change(input, { target: { files: [file] } });
  await screen.findByRole("button", { name: /^Load \d+ Employees$/ });
  return view;
}

describe("Import Employees", () => {
  it("opens on the template and the upload, with nothing to load yet", () => {
    renderScreen(<ImportEmployeesPage />);
    expect(screen.getByRole("heading", { level: 1, name: /Import Employees/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Download Template" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Load / })).toBeNull();
  });

  it("shows an update as the one field that changes, old and new", async () => {
    await uploadFile();
    // The review row exists, so the page opens filtered to it; widen to All.
    fireEvent.click(screen.getByRole("radio", { name: "All" }));
    expect(await screen.findByText("CNPS number:")).toBeInTheDocument();
    expect(screen.getByText("111")).toBeInTheDocument();
    expect(screen.getByText("222")).toBeInTheDocument();
  });

  it("asks who an ambiguous name is, and counts it once chosen", async () => {
    await uploadFile();
    const pick = await screen.findByRole("combobox", { name: "Who is row 4" });
    expect(screen.getByRole("button", { name: "Load 2 Employees" })).toBeInTheDocument();
    choose(pick, "e-9");
    await waitFor(() => expect(screen.getByRole("button", { name: "Load 3 Employees" })).toBeInTheDocument());
  });

  it("names every row that was not loaded, and why (PEO-21, PEO-45)", async () => {
    await uploadFile({
      "/employees/import/commit": {
        summary: { created: 1, updated: 0, unchanged: 0, skipped: 1, not_loaded: 1, failed: 0 },
        results: [
          { row: 2, status: "skip", full_name: "Ada One", message: "Left out during the review" },
          { row: 3, status: "created", employee_id: "n1", full_name: "Mbarga Paul", message: "Saved, but the leave balance was not loaded: no leave type" },
          { row: 4, status: "not_loaded", full_name: "Bo Two", message: "Nobody was picked for this row" },
          { row: 5, status: "unchanged", full_name: "Cy Three", message: null },
        ],
      },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Load \d+ Employees$/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Load Employees" }));
    const rows = (await screen.findAllByRole("listitem")).map((li) => li.textContent);
    expect(rows).toEqual([
      "Row 2, Ada One: Left out during the review",
      "Row 3, Mbarga Paul: Saved, but the leave balance was not loaded: no leave type",
      "Row 4, Bo Two: Nobody was picked for this row",
    ]);
  });

  it("says one employee, not one employees", async () => {
    const view = await uploadFile();
    fireEvent.click(screen.getByRole("radio", { name: "All" }));
    fireEvent.click(await screen.findByRole("checkbox", { name: "Load row 2" }));
    expect(await screen.findByRole("button", { name: "Load 1 Employee" })).toBeInTheDocument();
    view.unmount();
  });

  it("has no accessibility violations in the preview", async () => {
    const { container } = await uploadFile();
    expect(await axe(container)).toHaveNoViolations();
  });
});
