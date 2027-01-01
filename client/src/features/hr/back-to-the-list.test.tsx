/**
 * Press a total, open a row, press Back: the list is as it was left (lead,
 * 01/01/2027). Contracts, Training Sessions and Website Insights held the total
 * and the search in memory, and a list is taken down while its record is open.
 */
import { describe, expect, it, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes, useNavigate } from "react-router-dom";
import { apiClientMock, authContextMock, pageOf, renderScreen } from "@/test/screen-harness";
import { rowOffers } from "@/test/register-row";
import { Where } from "@/test/where";
import { ContractsPage } from "./contracts";
import { TrainingsPage } from "./trainings";
import { WebsiteInsightsPage } from "@/features/settings/website-insights";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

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
