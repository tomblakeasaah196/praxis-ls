/**
 * The Empower lists that are read a page at a time (owner, 5 Dec 2026).
 *
 * Every one of these used to fetch what the server would give without saying
 * more existed (fifty rows), then search, filter and count them in the browser.
 * A tenant with a fifty-first record could not open it.
 *
 * WHAT THESE PIN
 *
 *   - Each screen asks for ONE PAGE of twenty-five, and says how many there
 *     really are.
 *   - Search and filters are the SERVER's, and changing either starts again
 *     from the first page.
 *   - The figures that sit above a list (Deductions, the procedure register,
 *     the vacancy board's chips) come from their own call: a page of
 *     twenty-five cannot total the rest.
 *   - The Training screen still tells "the workspace has not got this" apart
 *     from "you may not open it", now that its list is a paged one.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { choose } from "@/test/choose";

import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";

const paged = vi.fn();
vi.mock("@/lib/api-client", async () => {
  const m = await apiClientMock();
  return { ...m, tenantPaged: (p: string) => paged(p) };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock());

const listAdvanceRequests = vi.fn();
vi.mock("@/lib/hr-api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/hr-api")>("@/lib/hr-api");
  return { ...actual, listAdvanceRequests: (...a: unknown[]) => listAdvanceRequests(...a) };
});

import { ApiError } from "@/lib/api-client";
import { DeductionsTab } from "./payroll-deductions";
import { SopsPage } from "./sops";
import { TrainingsPage } from "./trainings";
import { VacanciesPage } from "./vacancy";
import { TalentPoolView } from "./talent-pool";

const reply = (rows: unknown[], total = rows.length, figures?: Record<string, number>) => ({
  data: rows,
  total,
  limit: 25,
  offset: 0,
  hasMore: false,
  meta: figures ? { figures } : null,
});
const asked = () => paged.mock.calls.map((c) => String(c[0]));
const askedFor = (re: RegExp) => asked().filter((u) => re.test(u));

beforeEach(() => {
  paged.mockReset();
  paged.mockImplementation(async () => reply([]));
  listAdvanceRequests.mockReset();
  listAdvanceRequests.mockResolvedValue([]);
});

describe("Deductions", () => {
  const ADVANCE = {
    salary_advance_id: "d1",
    employee_id: "e1",
    employee_name: "Awa Nde",
    amount: 100000,
    instalments: 4,
    instalment_amount: 25000,
    first_period_code: "2026-12",
    status: "ACTIVE",
    kind: "ADVANCE",
    legal_basis: "ASSIGNMENT",
    recovered: 0,
    outstanding: 100000,
  };
  const routes = {
    // The tenant has more deductions than the page shows; these are over all of them.
    "/payroll/advances/summary": { outstanding: 480000, monthly: 90000, on_hold: 3, unbacked: 2 },
  };
  const open = () =>
    renderScreen(<DeductionsTab creating={null} onCreatingChange={() => {}} />, { routes });

  it("reads one page of twenty-five and says how many there are", async () => {
    paged.mockImplementation(async () => reply([ADVANCE], 61));
    open();

    await screen.findAllByText("Awa Nde");
    const url = askedFor(/\/payroll\/advances\?/)[0];
    expect(url).toMatch(/limit=25/);
    expect(url).toMatch(/offset=0/);
    expect(screen.getByText(/1 to 25 of 61/)).toBeInTheDocument();
  });

  it("takes the held-back warning from the summary, not from the page in view", async () => {
    // Not one row on this page is on hold; the tenant has three that are.
    paged.mockImplementation(async () => reply([ADVANCE], 61));
    open();

    expect(await screen.findByText("Deductions waiting for a schedule")).toBeInTheDocument();
  });

  it("asks the server for exactly the open requests, not the newest few", async () => {
    open();

    await screen.findByText("Outstanding");
    expect(listAdvanceRequests).toHaveBeenCalledWith({ status: "REQUESTED,AWAITING_SIGNATURE" });
  });

  it("searches on the server and starts again from the first page", async () => {
    paged.mockImplementation(async () => reply([ADVANCE], 61));
    open();

    await screen.findAllByText("Awa Nde");
    await userEvent.click(screen.getByRole("button", { name: /next/i }));
    await vi.waitFor(() => expect(askedFor(/offset=25/).length).toBeGreaterThan(0));

    await userEvent.type(screen.getByLabelText("Search deductions"), "Awa");
    await vi.waitFor(() => expect(askedFor(/q=Awa/).some((u) => /offset=0/.test(u))).toBe(true));
  });

  it("narrows by kind on the server", async () => {
    paged.mockImplementation(async () => reply([ADVANCE], 3));
    open();

    await screen.findAllByText("Awa Nde");
    choose(screen.getByLabelText("Kind"), "LOAN");
    await vi.waitFor(() => expect(askedFor(/kind=LOAN/).length).toBeGreaterThan(0));
  });
});

describe("the procedure register", () => {
  const SOP = {
    sop_document_id: "s1",
    title: "Customs clearance",
    category: "Customs",
    version_no: 2,
    is_active: true,
  };
  const routes = {
    "/sops/summary": { total: 55, active: 50, drafted: 40, categories: ["Customs", "Safety"] },
  };

  it("counts the register over every procedure and offers every category", async () => {
    paged.mockImplementation(async () => reply([SOP], 55, { all: 55, active: 50, archived: 5, unwritten: 15 }));
    renderScreen(<SopsPage view="procedures" />, { routes });

    await screen.findAllByText("Customs clearance");
    // 55 procedures, though the page holds one: the server counted them.
    for (const total of ["Procedures: 55", "Active: 50", "Not Written Yet: 15", "Archived: 5"])
      expect(screen.getByRole("button", { name: total })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Safety" })).toBeInTheDocument();
  });

  it("filters by category on the server", async () => {
    paged.mockImplementation(async () => reply([SOP], 55));
    renderScreen(<SopsPage view="procedures" />, { routes });

    await screen.findAllByText("Customs clearance");
    await userEvent.click(await screen.findByRole("button", { name: "Safety" }));
    await vi.waitFor(() => expect(askedFor(/\/sops\?.*category=Safety/).length).toBeGreaterThan(0));
  });

  it("searches on the server and reads twenty-five at a time", async () => {
    paged.mockImplementation(async () => reply([SOP], 55));
    renderScreen(<SopsPage view="procedures" />, { routes });

    await screen.findAllByText("Customs clearance");
    expect(askedFor(/\/sops\?/)[0]).toMatch(/limit=25/);
    await userEvent.type(screen.getByLabelText("Search procedures"), "customs");
    await vi.waitFor(() => expect(askedFor(/\/sops\?.*q=customs/).length).toBeGreaterThan(0));
  });
});

describe("Trainings", () => {
  const SESSION = {
    training_id: "t1",
    title: "Forklift safety",
    status: "SCHEDULED",
    mode: "IN_PERSON",
    starts_at: "2026-12-10T08:00:00Z",
    booked_count: 2,
    attended_count: 0,
  };

  it("reads one page of sessions and searches them on the server", async () => {
    paged.mockImplementation(async () => reply([SESSION], 80));
    renderScreen(<TrainingsPage />, { routes: { "/trainings/requirements": [] } });

    await screen.findAllByText("Forklift safety");
    expect(askedFor(/\/trainings\?/)[0]).toMatch(/limit=25/);
    expect(screen.getByText(/1 to 25 of 80/)).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText("Search sessions"), "fork");
    await vi.waitFor(() => expect(askedFor(/\/trainings\?.*q=fork/).length).toBeGreaterThan(0));
  });

  it("still says the workspace has not got Training, when it has not", async () => {
    paged.mockImplementation(async () => {
      throw new ApiError("FEATURE_DISABLED", "Training is off", 403);
    });
    renderScreen(<TrainingsPage />, { routes: { "/trainings/requirements": [] } });

    expect(await screen.findByText("Training is not enabled for this workspace")).toBeInTheDocument();
  });
});

describe("the vacancy board", () => {
  const VACANCY = { vacancy_id: "v1", title: "Customs Officer", status: "OPEN", public_token: "tok" };
  const routes = {
    "/vacancies/board-counts": { all: 90, draft: 4, open: 30, published: 12, paused: 2, closed: 54 },
    "/hr/careers-link": { base: "https://careers.example" },
  };
  const chip = (name: RegExp) => screen.getByRole("button", { name });

  it("takes the counts on the filter chips from the server, not from the page", async () => {
    paged.mockImplementation(async () => reply([VACANCY], 90));
    renderScreen(<VacanciesPage />, { routes });

    await screen.findAllByText("Customs Officer");
    // Ninety roles, though the page holds one.
    expect(await within(chip(/^All/)).findByText("90")).toBeInTheDocument();
    expect(within(chip(/^Published/)).getByText("12")).toBeInTheDocument();
    expect(askedFor(/\/vacancies\?/)[0]).toMatch(/limit=25/);
  });

  it("asks for Published as a flag, and for a status as a status", async () => {
    paged.mockImplementation(async () => reply([VACANCY], 12));
    renderScreen(<VacanciesPage />, { routes });

    await screen.findAllByText("Customs Officer");
    await userEvent.click(chip(/^Published/));
    await vi.waitFor(() => expect(askedFor(/\/vacancies\?.*published=1/).length).toBeGreaterThan(0));

    await userEvent.click(chip(/^Paused/));
    await vi.waitFor(() => expect(askedFor(/\/vacancies\?.*status=PAUSED/).length).toBeGreaterThan(0));
  });

  it("searches the roles on the server", async () => {
    paged.mockImplementation(async () => reply([VACANCY], 90));
    renderScreen(<VacanciesPage />, { routes });

    await screen.findAllByText("Customs Officer");
    await userEvent.type(screen.getByLabelText("Search roles"), "customs");
    await vi.waitFor(() => expect(askedFor(/\/vacancies\?.*q=customs/).length).toBeGreaterThan(0));
  });
});

describe("the talent pool", () => {
  it("reads past applicants a page at a time and searches them on the server", async () => {
    paged.mockImplementation(async (url: string) =>
      /\/vacancies\/talent-pool/.test(url)
        ? reply([{ applicant_id: "a1", full_name: "Paul K.", status: "TALENT_POOL", skills: ["Customs"] }], 210)
        : reply([]),
    );
    renderScreen(<TalentPoolView />, {});

    await screen.findAllByText("Paul K.");
    expect(askedFor(/\/vacancies\/talent-pool\?/)[0]).toMatch(/limit=25/);
    expect(screen.getByText(/1 to 25 of 210/)).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText("Search past applicants"), "customs");
    await vi.waitFor(() => expect(askedFor(/\/vacancies\/talent-pool\?.*q=customs/).length).toBeGreaterThan(0));
  });

  it("pages the people added by hand on their own", async () => {
    paged.mockImplementation(async (url: string) =>
      /^\/talent-pool/.test(url) ? reply([{ talent_pool_id: "t1", full_name: "Marie N.", skills: "Customs" }], 64) : reply([]),
    );
    renderScreen(<TalentPoolView />, {});

    await screen.findAllByText("Marie N.");
    expect(askedFor(/^\/talent-pool\?/)[0]).toMatch(/limit=25/);
    await userEvent.type(screen.getByLabelText("Search added by hand"), "marie");
    await vi.waitFor(() => expect(askedFor(/^\/talent-pool\?.*q=marie/).length).toBeGreaterThan(0));
  });
});
