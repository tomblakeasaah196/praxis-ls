/**
 * Press a total, open a row, press Back: the list is as it was left (lead,
 * 01/01/2027). Contracts, Training Sessions and Website Insights held the total
 * and the search in memory, and a list is taken down while its record is open.
 * Appraisals held its opened round and the page of its Ratings there. The link
 * at the top of a record goes back to the same place as the arrow.
 */
import type * as React from "react";
import { describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Route, Routes, useNavigate } from "react-router-dom";
import { apiClientMock, authContextMock, pageOf, renderScreen } from "@/test/screen-harness";
import { rowOffers } from "@/test/register-row";
import { Where } from "@/test/where";
import { NavTrailContext, type NavTrailValue } from "@/app/layout/nav-trail-context";
import { AppraisalsPage } from "./appraisal";
import { AppraisalReviewPage } from "./appraisal-review";
import { ContractPage } from "./contract-page";
import { ContractsPage } from "./contracts";
import { ProcedurePage } from "./procedure-page";
import { SopsPage } from "./sops";
import { TrainingSessionPage } from "./training-session-page";
import { TrainingsPage } from "./trainings";
import { WebsiteInsightsPage } from "@/features/settings/website-insights";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

/** The records the pages below open: enough of each for its page to draw its link back. */
const RECORDS = {
  "/trainings/t1": { training_id: "t1", title: "Forklift safety", status: "LIVE", mode: "IN_PERSON", notes: [], attendees: [] },
  "/contracts/c1/workspace": {
    contract: { hr_contract_id: "c1", employee_id: "e1", kind: "EMPLOYMENT", status: "DRAFT" }, catalog: [], clauses: [], review: [], language: "en",
  },
};

function Back() {
  const navigate = useNavigate();
  return <button onClick={() => navigate(-1)}>Back</button>;
}

const LISTS = [
  {
    name: "Contracts",
    at: "/hr/employees?view=contracts",
    list: <ContractsPage />,
    api: "/contracts",
    row: { hr_contract_id: "c1", employee_id: "e1", employee_name: "Ada Mbarga", kind: "EMPLOYMENT", status: "DRAFT", effective_on: "2026-06-01" },
    opens: "Ada Mbarga",
    total: "Drafts: 1",
    kept: "status=DRAFT",
    page: "/hr/contracts/:id",
    others: { "/contracts/lapsing": { probation: [], expiring: [] } },
  },
  {
    name: "Training Sessions",
    at: "/hr/training",
    list: <TrainingsPage />,
    api: "/trainings",
    row: { training_id: "t1", title: "Forklift safety", status: "LIVE", mode: "IN_PERSON" },
    opens: "Forklift safety",
    total: "Live: 1",
    kept: "status=LIVE",
    page: "/hr/training/sessions/:id",
    others: { "/trainings/requirements": [] },
  },
  {
    name: "Website Insights",
    at: "/settings/website/articles",
    list: <WebsiteInsightsPage />,
    api: "/insights",
    row: { insight_article_id: "a1", kind: "article", title_en: "Customs in 2027", is_published: false },
    opens: "Customs in 2027",
    total: "Drafts: 1",
    kept: "state=DRAFT",
    page: "/settings/website/articles/:id",
    others: {},
  },
];

describe("back on the list, the total is still pressed", () => {
  it.each(LISTS)("$name", async ({ at, list, api, row, opens, total, kept, page, others }) => {
    const user = userEvent.setup();
    const asked: string[] = [];
    renderScreen(
      <>
        <Routes>
          <Route path={at.split("?")[0]} element={list} />
          <Route path={page} element={<p>The record</p>} />
        </Routes>
        <Back />
        <Where />
      </>,
      {
        path: at,
        routes: {
          ...others,
          [api]: (path: string) => {
            asked.push(path);
            return pageOf([row], { all: 3, draft: 1, live: 1 }, 1);
          },
        },
      },
    );
    await user.click(await screen.findByRole("button", { name: total }));
    await waitFor(() => expect(asked.at(-1)).toContain(kept));
    await user.click((await rowOffers(opens)).open);
    expect(await screen.findByText("The record")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(await screen.findByRole("button", { name: total })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("where")).toHaveTextContent(kept);
    expect(asked.at(-1)).toContain(kept);
  });
});

describe("Appraisals", () => {
  const ROUNDS = Array.from({ length: 8 }, (_, i) => ({
    appraisal_cycle_id: `c${i + 1}`, name: `Round ${i + 1}`, starts_on: "2026-01-01", ends_on: "2026-06-30",
    status: "CLOSED", review_count: 1, settled_count: 1, self_count: 1,
  }));
  const rating = (n: number) => ({
    appraisal_id: `a${n}`, appraisal_review_id: `r${n}`, employee_name: `Person ${n}`, metric: "Punctuality",
    cycle_name: "Round 1", period_code: "H1", rating: 4, scale_max: 5,
  });

  const open = (path = "/hr/appraisals") =>
    renderScreen(
      <>
        <Routes>
          <Route path="/hr/appraisals" element={<AppraisalsPage />} />
          <Route path="/hr/appraisals/:reviewId" element={<p>The review</p>} />
        </Routes>
        <Back />
        <Where />
      </>,
      {
        path,
        routes: {
          "/appraisals/cycles": ROUNDS,
          "/appraisals/reviews": (asked: string) => [{ appraisal_review_id: `r-${asked.split("cycle_id=")[1]}`, employee_name: "Ada Mbarga", status: "FINALISED" }],
          "/appraisals": (asked: string) => {
            const from = Number(new URLSearchParams(asked.split("?")[1]).get("offset")) || 0;
            return pageOf(Array.from({ length: Math.min(25, 30 - from) }, (_, i) => rating(from + i + 1)), { all: 30 }, 30);
          },
        },
      },
    );

  it("finds the page of Ratings and the opened round again", async () => {
    const user = userEvent.setup();
    open();
    await user.click((await screen.findAllByRole("button", { name: "Reviews" }))[0]);
    expect(await screen.findByRole("link", { name: /Ada Mbarga/ })).toHaveAttribute("href", "/hr/appraisals/r-c1");
    await user.click(screen.getByRole("button", { name: /next/i }));
    await user.click((await rowOffers("Person 30")).open);
    expect(await screen.findByText("The review")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Back" }));
    expect((await rowOffers("Person 30")).row).toBeInTheDocument();
    expect(await screen.findByRole("link", { name: /Ada Mbarga/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Hide Reviews" })).toBeInTheDocument();
  });

  it("shows the round that was opened, when it is one of the older ones", async () => {
    open("/hr/appraisals?round=c8");
    expect(await screen.findByRole("link", { name: /Ada Mbarga/ })).toHaveAttribute("href", "/hr/appraisals/r-c8");
    expect(screen.getByText("Round 8")).toBeInTheDocument();
    // The one beside it stays behind Show All.
    expect(screen.queryByText("Round 7")).not.toBeInTheDocument();
  });
});

/** The link at the top of a record, for a reader who came through these addresses, the last one first. */
describe("the link back of a page goes to its own list, as it was left", () => {
  const PAGES = [
    { name: "Appraisals", page: <AppraisalReviewPage />, at: "/hr/appraisals/r1", pattern: "/hr/appraisals/:reviewId",
      came: ["/hr/appraisals?round=c1&list_page=2"], to: "/hr/appraisals?round=c1&list_page=2", bare: "/hr/appraisals" },
    { name: "Procedures", page: <ProcedurePage />, at: "/hr/training/procedures/s1", pattern: "/hr/training/procedures/:procedureId",
      came: ["/hr/training?status=LIVE", "/hr/training?view=procedures&state=active"], to: "/hr/training?view=procedures&state=active", bare: "/hr/training?view=procedures" },
    { name: "Training", page: <TrainingSessionPage />, at: "/hr/training/sessions/t1", pattern: "/hr/training/sessions/:trainingId",
      came: ["/hr/training?view=procedures&state=active", "/hr/training?status=LIVE"], to: "/hr/training?status=LIVE", bare: "/hr/training" },
    { name: "Contracts", page: <ContractPage />, at: "/hr/contracts/c1", pattern: "/hr/contracts/:contractId",
      came: ["/hr/employees?q=Ada", "/hr/employees?view=contracts&status=DRAFT"], to: "/hr/employees?view=contracts&status=DRAFT", bare: "/hr/employees?view=contracts" },
  ];
  const back = async (name: string, page: React.ReactElement, path: string, pattern: string, came: string[]) => {
    renderScreen(
      <NavTrailContext.Provider
        value={{ steps: () => came.map((url, i) => ({ delta: -1 - i, entry: { idx: i, url, label: "", context: undefined } })) } as unknown as NavTrailValue}
      >
        {page}
      </NavTrailContext.Provider>,
      { path, pattern, routes: RECORDS },
    );
    return (await screen.findByRole("link", { name: new RegExp(name) })).getAttribute("href");
  };

  it.each(PAGES)("$name", async ({ name, page, at, pattern, came, to }) => {
    expect(await back(name, page, at, pattern, came)).toBe(to);
  });

  it.each(PAGES)("$name, opened from a link", async ({ name, page, at, pattern, bare }) => {
    expect(await back(name, page, at, pattern, ["/workspace"])).toBe(bare);
  });
});

/** The app keeps what a list answered for thirty seconds (lib/query-client.ts). */
describe("a list is read again after a change on the page of a record", () => {
  const open = (path: string, screens: Record<string, React.ReactElement>, routes: Record<string, unknown>) =>
    renderScreen(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 30_000 } } })}>
        <Routes>
          {Object.entries(screens).map(([at, page]) => (
            <Route key={at} path={at} element={page} />
          ))}
        </Routes>
        <Back />
      </QueryClientProvider>,
      { path, routes },
    );

  it("a training session that was started", async () => {
    const user = userEvent.setup();
    const asked: string[] = [];
    const session = { ...RECORDS["/trainings/t1"], status: "SCHEDULED", starts_at: "2099-01-10T08:00:00Z" };
    open(
      "/hr/training",
      { "/hr/training": <TrainingsPage />, "/hr/training/sessions/:trainingId": <TrainingSessionPage /> },
      {
        "/trainings/requirements": [],
        "/trainings/t1": session,
        "/trainings": (path: string) => {
          asked.push(path);
          return pageOf([session], { all: 1 });
        },
      },
    );
    await user.click((await rowOffers("Forklift safety")).open);
    // Read and left alone, the list is not asked for again.
    await screen.findByRole("button", { name: "Start Session" });
    await user.click(screen.getByRole("button", { name: "Back" }));
    await user.click((await rowOffers("Forklift safety")).open);
    expect(asked).toHaveLength(1);

    await user.click(await screen.findByRole("button", { name: "Start Session" }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Start Session" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await user.click(screen.getByRole("button", { name: "Back" }));
    await waitFor(() => expect(asked).toHaveLength(2));
  });

  it("a procedure that was just written", async () => {
    const user = userEvent.setup();
    const asked: string[] = [];
    open(
      "/hr/training?view=procedures",
      { "/hr/training": <SopsPage view="procedures" />, "/hr/training/procedures/:procedureId": <p>The procedure</p> },
      {
        "/sops/summary": { total: 0, active: 0, drafted: 0, categories: [] },
        "/sops": (path: string) => {
          // POST /sops asks for the bare address, a list for a page of it.
          if (!path.includes("?")) return { sop_document_id: "s2", title: "Gate Check" };
          asked.push(path);
          return pageOf([], { all: 0 });
        },
      },
    );
    await screen.findByText("No procedures yet");
    await user.click(screen.getByRole("button", { name: "New Procedure" }));
    const form = within(await screen.findByRole("dialog", { name: "New Procedure" }));
    await user.type(form.getByRole("textbox", { name: /Title/ }), "Gate Check");
    const before = asked.length;
    await user.click(form.getByRole("button", { name: "Save and Open" }));
    expect(await screen.findByText("The procedure")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Back" }));
    await waitFor(() => expect(asked.length).toBeGreaterThan(before));
  });
});
