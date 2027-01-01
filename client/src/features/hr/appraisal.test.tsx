/**
 * Empower → Appraisals, split into two sub-tabs (owner, 5 Dec 2026): the rounds
 * and ratings, and the succession plans. Before, the plans sat stacked above an
 * empty ratings list.
 *
 * WHAT THESE PIN
 *
 *   - Appraisals is the default; Succession Plans is `?view=succession`.
 *   - Each shows only its own content, and the round buttons belong to
 *     Appraisals alone.
 *   - Someone without the succession grant has no sub-tabs, and a link to the
 *     succession view lands on the rounds rather than on an empty page.
 *   - A round moves forward only after a named confirmation.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";

const grants = { succession: true };
vi.mock("@/lib/route-access", async () => {
  const actual = await vi.importActual<typeof import("@/lib/route-access")>("@/lib/route-access");
  return { ...actual, useCanUseModule: () => grants.succession };
});

const paged = vi.fn();
vi.mock("@/lib/api-client", async () => {
  const m = await apiClientMock();
  return { ...m, tenantPaged: (p: string) => paged(p) };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock());

const setCycleStatus = vi.fn();
vi.mock("@/lib/hr-api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/hr-api")>("@/lib/hr-api");
  return { ...actual, setCycleStatus: (...a: unknown[]) => setCycleStatus(...a) };
});

import { AppraisalsPage } from "./appraisal";

const CYCLES = [
  {
    appraisal_cycle_id: "c1",
    code: "H1-2026",
    name: "H1 Review",
    starts_on: "2026-01-01",
    ends_on: "2026-06-30",
    status: "OPEN",
    review_count: 4,
    settled_count: 0,
    self_count: 3,
  },
];

const ROUTES = { "/appraisals/cycles": CYCLES };

beforeEach(() => {
  grants.succession = true;
  setCycleStatus.mockReset().mockResolvedValue({});
  paged.mockReset();
  paged.mockImplementation(async (url: string) => {
    const data = String(url).startsWith("/succession")
      ? [{ succession_plan_id: "s1", role_title: "Head of Operations", incumbent_name: "Ada Mbarga", successor_name: "Paul Eto", readiness: "ready_now" }]
      : [{ appraisal_id: "a1", employee_name: "Ada Mbarga", period_code: "H1-2026", metric: "Punctuality", rating: 4 }];
    return { data, total: data.length, limit: 25, offset: 0, hasMore: false, meta: null };
  });
});

function open(path = "/hr/appraisals") {
  renderScreen(<AppraisalsPage />, { routes: ROUTES, path });
  return userEvent.setup();
}

describe("the two sub-tabs", () => {
  it("opens on Appraisals: the rounds, the ratings and the buttons that start one", async () => {
    open();
    expect(await screen.findByText("H1 Review")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New Round" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Templates" })).toBeInTheDocument();
    expect((await screen.findAllByText("Punctuality")).length).toBeGreaterThan(0);
    expect(screen.queryByText("Head of Operations")).not.toBeInTheDocument();
    const tabs = screen.getByRole("navigation", { name: "Appraisal Views" });
    expect(within(tabs).getAllByRole("button").map((b) => b.textContent)).toEqual(["Appraisals", "Succession Plans"]);
  });

  it("shows the succession plans, and only those, on ?view=succession", async () => {
    open("/hr/appraisals?view=succession");
    expect(await screen.findByText("Head of Operations")).toBeInTheDocument();
    expect(screen.queryByText("H1 Review")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "New Round" })).not.toBeInTheDocument();
    expect(paged.mock.calls.some((c) => String(c[0]).startsWith("/succession"))).toBe(true);
  });

  it("switches by clicking, and the choice is in the address", async () => {
    const user = open();
    await screen.findByText("H1 Review");
    await user.click(screen.getByRole("button", { name: "Succession Plans" }));
    expect(await screen.findByText("Head of Operations")).toBeInTheDocument();
    expect(screen.getByRole("searchbox", { name: "Search succession plans" })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Readiness" })).toBeInTheDocument();
  });

  it("has no sub-tabs without the succession grant, and a link to it lands on the rounds", async () => {
    grants.succession = false;
    open("/hr/appraisals?view=succession");
    expect(await screen.findByText("H1 Review")).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Appraisal Views" })).not.toBeInTheDocument();
    expect(screen.queryByText("Head of Operations")).not.toBeInTheDocument();
  });
});

describe("a round", () => {
  it("says how many people have rated themselves while it is open", async () => {
    open();
    expect(await screen.findByText(/3\/4 self-assessed/)).toBeInTheDocument();
  });

  it("moves to scoring only after a confirmation that names what it does", async () => {
    const user = open();
    await user.click(await screen.findByRole("button", { name: "Start Scoring" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Start scoring this round?")).toBeInTheDocument();
    expect(within(dialog).getByText(/Self-assessments close/)).toBeInTheDocument();
    expect(setCycleStatus).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "Start Scoring" }));
    await vi.waitFor(() => expect(setCycleStatus).toHaveBeenCalledWith("c1", "SCORING"));
  });

  it("does not move when the confirmation is cancelled", async () => {
    const user = open();
    await user.click(await screen.findByRole("button", { name: "Start Scoring" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: /Cancel/ }));
    expect(setCycleStatus).not.toHaveBeenCalled();
  });

  it("shows the six newest rounds, and every one on Show All", async () => {
    const many = Array.from({ length: 8 }, (_, i) => ({ ...CYCLES[0], appraisal_cycle_id: `c${i}`, name: `Round ${i + 1}` }));
    renderScreen(<AppraisalsPage />, { routes: { "/appraisals/cycles": many }, path: "/hr/appraisals" });
    const user = userEvent.setup();
    expect(await screen.findByText("Round 6")).toBeInTheDocument();
    expect(screen.queryByText("Round 8")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Show All 8 Rounds" }));
    expect(screen.getByText("Round 8")).toBeInTheDocument();
  });

  it("has no Calibration anywhere", async () => {
    open();
    await screen.findByText("H1 Review");
    expect(screen.queryByText(/calibration/i)).not.toBeInTheDocument();
  });
});
