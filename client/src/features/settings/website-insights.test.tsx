/**
 * The website's articles (owner, 31/12/2026): a row opens the article and has no
 * button; the totals and the search are the server's; Publish, Unpublish, Pin
 * and Delete are on the article's own page, and each asks first.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes, useLocation } from "react-router-dom";
import { apiClientMock, authContextMock, pageOf, renderScreen } from "@/test/screen-harness";
import { rowOffers } from "@/test/register-row";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

const calls = vi.hoisted(() => ({ publishInsight: vi.fn(), deleteInsight: vi.fn() }));
vi.mock("@/lib/insights-api", async (orig) => ({ ...(await orig<typeof import("@/lib/insights-api")>()), ...calls }));

import { WebsiteInsightsPage } from "./website-insights";
import { WebsiteInsightEditorPage } from "./website-insight-editor";

const A = (over: Record<string, unknown> = {}) => ({
  insight_article_id: "a1", title_en: "Customs in 2027", title_fr: null, slug_en: "customs-in-2027", slug_fr: null,
  body_en: "Text", body_fr: null, kind: "article", tags: [], is_published: false, published_at: null, pinned_until: null, ...over,
});
const TOTALS = { all: 4, published: 1, scheduled: 1, draft: 2 };
function Where() {
  return <output aria-label="where">{useLocation().pathname}</output>;
}
const asked: string[] = [];
const open = (path: string, article = A()) =>
  renderScreen(
    <>
      <Routes>
        <Route path="/settings/website/articles" element={<WebsiteInsightsPage />} />
        <Route path="/settings/website/articles/:articleId" element={<WebsiteInsightEditorPage />} />
      </Routes>
      <Where />
    </>,
    {
      path,
      routes: {
        "/insights/a1": article,
        "/insights": (p: string) => {
          asked.push(p);
          return pageOf([article], TOTALS, 4);
        },
      },
    },
  );
const LIST = "/settings/website/articles";

beforeEach(() => {
  asked.length = 0;
  Object.values(calls).forEach((f) => f.mockReset().mockResolvedValue({}));
});

describe("the list of articles", () => {
  it.each([
    ["a draft", A()],
    ["a published announcement", A({ kind: "announcement", is_published: true, published_at: "2026-01-04T09:00:00Z" })],
  ])("opens %s from its row, which has no button of its own", async (_what, article) => {
    open(LIST, article);
    const { open: opener, buttons } = await rowOffers("Customs in 2027");
    expect(buttons).toEqual([]);
    await userEvent.click(opener);
    expect(screen.getByLabelText("where")).toHaveTextContent(`${LIST}/a1`);
  });

  it("searches, narrows and counts on the server", async () => {
    open(LIST);
    await userEvent.click(await screen.findByRole("button", { name: "Drafts: 2" }));
    await waitFor(() => expect(asked.at(-1)).toMatch(/state=DRAFT/));
    await userEvent.type(screen.getByRole("searchbox", { name: "Search articles" }), "customs");
    await waitFor(() => expect(asked.at(-1)).toMatch(/q=customs/));
    await userEvent.click(screen.getByRole("radio", { name: "Announcements" }));
    await waitFor(() => expect(asked.at(-1)).toMatch(/kind=announcement/));
    expect(asked.at(-1)).toMatch(/limit=50/);
  });
});

describe("the article's page", () => {
  const more = async (item: string) => {
    await userEvent.click(await screen.findByRole("button", { name: "Article actions" }));
    return screen.findByRole("menuitem", { name: item });
  };
  const answer = async (question: string, button: string) =>
    userEvent.click(within(await screen.findByRole("dialog", { name: question })).getByRole("button", { name: button }));

  it("publishes a draft after asking, and not on Cancel", async () => {
    open(`${LIST}/a1`);
    await userEvent.click(await screen.findByRole("button", { name: "Publish" }));
    await answer("Publish this article?", "Cancel");
    expect(calls.publishInsight).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Publish" }));
    await answer("Publish this article?", "Publish");
    await waitFor(() => expect(calls.publishInsight).toHaveBeenCalledWith("a1", true));
  });

  it("does not publish what has no body, nor what is typed and not saved", async () => {
    const { unmount } = open(`${LIST}/a1`, A({ body_en: null }));
    await userEvent.click(await screen.findByRole("button", { name: "Publish" }));
    expect(await screen.findByText("Give it an address and a body first.")).toBeInTheDocument();
    unmount();
    open(`${LIST}/a1`);
    await screen.findByRole("button", { name: "Publish" });
    await userEvent.type(screen.getAllByDisplayValue("Customs in 2027")[0], "!");
    await userEvent.click(screen.getByRole("button", { name: "Publish" }));
    expect(await screen.findByText("Save your changes first.")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(calls.publishInsight).not.toHaveBeenCalled();
  });

  it("takes a published one off the site from the three dots, and does not offer to delete it before", async () => {
    open(`${LIST}/a1`, A({ is_published: true, published_at: "2026-01-04T09:00:00Z" }));
    const unpublish = await more("Unpublish");
    expect(screen.getByRole("menuitem", { name: "Delete" })).toHaveAttribute("data-disabled");
    await userEvent.click(unpublish);
    await answer("Take this article off the site?", "Unpublish");
    await waitFor(() => expect(calls.publishInsight).toHaveBeenCalledWith("a1", false));
    expect(screen.queryByRole("button", { name: "Publish" })).toBeNull();
  });

  it("deletes a draft after asking, and goes back to the list", async () => {
    open(`${LIST}/a1`);
    await userEvent.click(await more("Delete"));
    await answer("Delete this article?", "Delete");
    await waitFor(() => expect(calls.deleteInsight).toHaveBeenCalledWith("a1"));
    await waitFor(() => expect(screen.getByLabelText("where").textContent).toBe(LIST));
  });

  it("says what the server refused, and stays", async () => {
    const { ApiError } = await import("@/lib/api-client");
    calls.publishInsight.mockRejectedValue(new ApiError("NO_SLUG", "Give the article a slug before publishing it", 422));
    open(`${LIST}/a1`);
    await userEvent.click(await screen.findByRole("button", { name: "Publish" }));
    await answer("Publish this article?", "Publish");
    expect(await screen.findByText(/Give the article a slug/)).toBeInTheDocument();
    expect(screen.getByLabelText("where")).toHaveTextContent(`${LIST}/a1`);
  });
});
