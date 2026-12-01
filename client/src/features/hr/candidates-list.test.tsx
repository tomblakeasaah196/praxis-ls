/**
 * The all-candidates list (owner request, 1 Dec 2026).
 *
 * WHAT THESE PIN
 *
 *   - Every applicant across every role is listed, and the role filter narrows
 *     it, including to open applications with no role at all.
 *   - Search reaches a skill, not only a name: "who do we have that knows
 *     customs?" is the question the list exists for.
 *   - A row opens the candidate's PAGE, not a drawer.
 *   - A bulk Reject asks first, names the count, and sends one request.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, within } from "@testing-library/react";

/** The data rows' first cells, in order. The name also appears in the row
 *  activator's and the checkbox's accessible names, so text queries see it
 *  more than once; the row is the unit a person reads. */
async function names(): Promise<string[]> {
  await screen.findAllByRole("row");
  return screen
    .getAllByRole("row")
    .slice(1)
    .map((r) => (r.textContent || "").match(/Marie Nguema|Paul Ekane|Awa Bello/)?.[0] || "");
}
import userEvent from "@testing-library/user-event";
import { Routes, Route } from "react-router-dom";

import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

const bulkStatus = vi.fn();
vi.mock("@/lib/candidate-api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/candidate-api")>("@/lib/candidate-api");
  return { ...actual, bulkStatus: (...a: unknown[]) => bulkStatus(...a) };
});

import { CandidatesList } from "./candidates-list";
import type { CandidateRow } from "@/lib/candidate-api";
import type { Vacancy } from "@/lib/hr-api";

const row = (over: Partial<CandidateRow>): CandidateRow => ({
  applicant_id: "a",
  vacancy_id: "v1",
  full_name: "Someone",
  status: "APPLIED",
  other_applications: 0,
  document_count: 0,
  note_count: 0,
  ...over,
});

const ROWS: CandidateRow[] = [
  row({ applicant_id: "a1", full_name: "Marie Nguema", vacancy_id: "v1", vacancy_title: "Customs Officer", skills: ["customs", "freight"], ai_score: 82, ai_provisional: false, applied_at: "2026-11-20" }),
  row({ applicant_id: "a2", full_name: "Paul Ekane", vacancy_id: "v2", vacancy_title: "Driver", status: "SHORTLISTED", applied_at: "2026-11-25" }),
  row({ applicant_id: "a3", full_name: "Awa Bello", vacancy_id: null, vacancy_title: null, status: "TALENT_POOL", applied_at: "2026-10-01" }),
];
const VACANCIES = [
  { vacancy_id: "v1", title: "Customs Officer", status: "OPEN" },
  { vacancy_id: "v2", title: "Driver", status: "OPEN" },
] as Vacancy[];


function renderList(roleFilter = "") {
  let current = roleFilter;
  const onRole = vi.fn((v: string) => {
    current = v;
  });
  const utils = renderScreen(
    <Routes>
      <Route
        path="/hr/vacancies"
        element={<CandidatesList vacancies={VACANCIES} roleFilter={current} onRoleFilter={onRole} />}
      />
      <Route path="/hr/candidates/:applicantId" element={<p>Candidate page opened</p>} />
    </Routes>,
    { path: "/hr/vacancies", routes: { "/candidates": ROWS, "/candidates/bulk-status": { moved: 2, failed: [] } } },
  );
  return { ...utils, onRole };
}

beforeEach(() => {
  bulkStatus.mockReset();
  bulkStatus.mockResolvedValue({ moved: 2, failed: [] });
});

describe("CandidatesList", () => {
  it("lists every applicant across roles, newest first", async () => {
    renderList();
    await screen.findAllByText(/Paul Ekane/);
    expect(await names()).toEqual(["Paul Ekane", "Marie Nguema", "Awa Bello"]);
    expect(screen.getAllByText("Open application").length).toBeGreaterThan(0);
  });

  it("narrows to one role, or to open applications", async () => {
    renderList("v1");
    await screen.findAllByText(/Marie Nguema/);
    expect(await names()).toEqual(["Marie Nguema"]);
  });

  it("narrows to open applications with no role", async () => {
    renderList("none");
    await screen.findAllByText(/Awa Bello/);
    expect(await names()).toEqual(["Awa Bello"]);
  });

  it("searches skills as well as names", async () => {
    renderList();
    await screen.findAllByText(/Marie Nguema/);
    await userEvent.type(screen.getByLabelText("Search candidates"), "customs");
    expect(await names()).toEqual(["Marie Nguema"]);
  });

  it("opens the candidate's page from a row", async () => {
    renderList();
    await screen.findAllByText(/Marie Nguema/);
    const row = screen.getAllByRole("row").find((r) => /Marie Nguema/.test(r.textContent || ""))!;
    await userEvent.click(within(row).getAllByRole("button")[0]);
    expect(await screen.findByText("Candidate page opened")).toBeInTheDocument();
  });

  it("asks before a bulk Reject, then moves the selected rows in one request", async () => {
    renderList();
    await screen.findAllByText(/Marie Nguema/);
    // The list mounts a table and, under it, the narrow-screen cards; the
    // table is the one a desktop sees.
    const table = screen.getByRole("table");
    const boxes = within(table).getAllByRole("checkbox", { name: /Marie Nguema|Paul Ekane/ });
    for (const b of boxes) await userEvent.click(b);
    await userEvent.click(screen.getByRole("button", { name: "Reject" }));
    const dialog = await screen.findByRole("alertdialog").catch(() => screen.findByRole("dialog"));
    expect(within(dialog).getByText("Reject 2 candidates?")).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Reject Them" }));
    expect(bulkStatus).toHaveBeenCalledTimes(1);
    expect(bulkStatus.mock.calls[0][1]).toBe("REJECTED");
    expect(new Set(bulkStatus.mock.calls[0][0])).toEqual(new Set(["a1", "a2"]));
  });
});
