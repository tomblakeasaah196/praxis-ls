/**
 * The all-candidates list (owner request, 1 Dec 2026).
 *
 * WHAT THESE PIN
 *
 *   - Every applicant across every role is listed, and the role filter narrows
 *     it, including to open applications with no role at all.
 *   - Search reaches a skill, not only a name: "who do we have that knows
 *     customs?" is the question the list exists for.
 *   - Role, stage, search and sort are the SERVER's, and the list is read a
 *     page at a time. A list that fetched five hundred and filtered them in the
 *     browser could not show the five hundred and first.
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
import { choose, optionsOf, untilOffered } from "@/test/choose";
import { Routes, Route } from "react-router-dom";

import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";

const paged = vi.fn();
vi.mock("@/lib/api-client", async () => {
  const m = await apiClientMock();
  return { ...m, tenantPaged: (p: string) => paged(p) };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock());

const bulkStatus = vi.fn();
vi.mock("@/lib/candidate-api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/candidate-api")>("@/lib/candidate-api");
  return { ...actual, bulkStatus: (...a: unknown[]) => bulkStatus(...a) };
});

import { CandidatesList } from "./candidates-list";
import type { CandidateRow } from "@/lib/candidate-api";
import { forgetOrders } from "@/lib/list-order";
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


/** A server that answers as the real one does: filter, search, sort, then slice. */
function serve(all: CandidateRow[], total?: number) {
  return async (url: string) => {
    const u = new URL(url, "http://x");
    const role = u.searchParams.get("vacancy_id");
    const status = u.searchParams.get("status");
    const term = (u.searchParams.get("q") || "").toLowerCase();
    const sort = u.searchParams.get("sort") || "-applied_at";
    let out = all.filter((r) => (!role ? true : role === "none" ? !r.vacancy_id : r.vacancy_id === role));
    if (status) out = out.filter((r) => r.status === status);
    if (term) {
      out = out.filter((r) =>
        [r.full_name, r.vacancy_title, ...(r.skills || [])].filter(Boolean).some((v) => String(v).toLowerCase().includes(term)),
      );
    }
    out = [...out].sort((a, b) =>
      sort === "name"
        ? a.full_name.localeCompare(b.full_name)
        : String(b.applied_at || "").localeCompare(String(a.applied_at || "")),
    );
    const limit = Number(u.searchParams.get("limit") || 25);
    const offset = Number(u.searchParams.get("offset") || 0);
    return { data: out.slice(offset, offset + limit), total: total ?? out.length, limit, offset, hasMore: false, meta: null };
  };
}

const asked = () => paged.mock.calls.map((c) => String(c[0]));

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
    {
      path: "/hr/vacancies",
      routes: {
        "/candidates/bulk-status": { moved: 2, failed: [] },
        "/candidates/stage-counts": { APPLIED: 1, SHORTLISTED: 1, TALENT_POOL: 1 },
      },
    },
  );
  return { ...utils, onRole };
}

beforeEach(() => {
  forgetOrders();
  paged.mockReset();
  paged.mockImplementation(serve(ROWS));
  bulkStatus.mockReset();
  bulkStatus.mockResolvedValue({ moved: 2, failed: [] });
});

describe("CandidatesList", () => {
  it("lists every applicant across roles, newest first", async () => {
    renderList();
    await screen.findAllByText(/Paul Ekane/);
    expect(await names()).toEqual(["Paul Ekane", "Marie Nguema", "Awa Bello"]);
    expect(screen.getAllByText("Open application").length).toBeGreaterThan(0);
    // One page of twenty-five, newest first, asked of the server.
    expect(asked()[0]).toMatch(/limit=25/);
    expect(asked()[0]).toMatch(/offset=0/);
    expect(asked()[0]).not.toMatch(/sort=/);
  });

  it("shows the stage counts of the role in view, from the server", async () => {
    renderList();
    await screen.findAllByText(/Paul Ekane/);
    const stage = screen.getByRole("combobox", { name: "Stage" });
    await untilOffered(stage, "Every Stage (3)");
    expect(optionsOf(stage)).toContain("Shortlisted (1)");
  });

  it("narrows to one role, or to open applications", async () => {
    renderList("v1");
    await screen.findAllByText(/Marie Nguema/);
    expect(await names()).toEqual(["Marie Nguema"]);
    expect(asked().some((u) => /vacancy_id=v1/.test(u))).toBe(true);
  });

  it("narrows to open applications with no role", async () => {
    renderList("none");
    await screen.findAllByText(/Awa Bello/);
    expect(await names()).toEqual(["Awa Bello"]);
    expect(asked().some((u) => /vacancy_id=none/.test(u))).toBe(true);
  });

  it("searches skills as well as names", async () => {
    renderList();
    await screen.findAllByText(/Marie Nguema/);
    await userEvent.type(screen.getByLabelText("Search candidates"), "customs");
    // The search is the server's, so a person on page four can be found.
    await vi.waitFor(() => expect(asked().some((u) => /q=customs/.test(u))).toBe(true));
    await vi.waitFor(async () => expect(await names()).toEqual(["Marie Nguema"]));
  });

  it("asks for the next page, and starts again from the first when the question changes", async () => {
    const many = Array.from({ length: 60 }, (_, i) =>
      row({ applicant_id: `n${i}`, full_name: `Marie Nguema ${i}`, applied_at: `2026-01-${String((i % 28) + 1).padStart(2, "0")}` }),
    );
    paged.mockImplementation(serve(many));
    renderList();
    await screen.findAllByText(/Marie Nguema/);
    expect(screen.getByText(/1 to 25 of 60/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Next" }));
    await vi.waitFor(() => expect(asked().some((u) => /offset=25/.test(u))).toBe(true));
    await userEvent.type(screen.getByLabelText("Search candidates"), "9");
    await vi.waitFor(() => expect(asked().some((u) => /q=9/.test(u) && /offset=0/.test(u))).toBe(true));
  });

  it("sorts on the server", async () => {
    renderList();
    await screen.findAllByText(/Marie Nguema/);
    const sort = screen.getByRole("combobox", { name: "Sort by" });
    expect(optionsOf(sort)).toEqual(expect.arrayContaining(["Applied, Newest First", "Updated, Newest First", "Next Interview, Soonest First", "AI Match, Highest First"]));
    choose(sort, "name");
    await vi.waitFor(() => expect(asked().some((u) => /sort=name/.test(u))).toBe(true));
    await vi.waitFor(async () => expect(await names()).toEqual(["Awa Bello", "Marie Nguema", "Paul Ekane"]));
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
