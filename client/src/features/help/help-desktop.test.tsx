/**
 * The Help Center on a computer (doc/HELP_CENTER.md decisions 29 to 31).
 *
 * jsdom draws no breakpoints, so what is pinned here is what the layout is
 * MADE of: an article's two rails and what they hold, the reader's own
 * language asked for, and an order that suits a phone (the answer, then the
 * sections, then the moments; the rails are extra elements a phone never
 * draws, never a reordering of the text). The folders and an article read one
 * part at a time are article-folders.test.tsx.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { NavAccess } from "@/lib/nav-access";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";
import type { HelpChapter, HelpContents, HelpMoment } from "./help-api";

vi.mock("./help-api", async (orig) => {
  const real = await orig<typeof import("./help-api")>();
  return {
    ...real,
    getContents: vi.fn(),
    getChapter: vi.fn(),
    getForScreen: vi.fn(),
    searchHelp: vi.fn(),
    askHelp: vi.fn(),
  };
});
vi.mock("./video-api", async (orig) => {
  const real = await orig<typeof import("./video-api")>();
  return { ...real, fetchLibrary: vi.fn(async () => []) };
});

import * as api from "./help-api";
import { HelpPage } from "./help-page";

const access: NavAccess = {
  modules: ["MOD-51"],
  groups: ["transact"],
  byGroup: { transact: ["MOD-51"] },
  isCeo: false,
  version: "MOD-51",
};

function At({ url }: { url: string }) {
  return (
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[url]}>
        <ShellContext.Provider
          value={{
            access,
            ready: true,
            resolved: true,
            prefs: EMPTY_SHELL_PREFS,
            setPrefs: () => {},
            grantNotice: null,
            dismissGrantNotice: () => {},
          }}
        >
          <HelpPage />
        </ShellContext.Provider>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

const CONTENTS: HelpContents = {
  chapters: [
    {
      slug: "getting-started",
      title: "Getting Started",
      summary: "Your first day.",
      area: null,
      areas: [],
      order: 0,
      whole: false,
      sections: [
        { id: "gs-sign-in", title: "Sign In", screen: "/login", tasks: [] },
      ],
    },
    {
      slug: "finance",
      title: "Finance",
      summary: "Journals and invoices.",
      area: "billing",
      areas: [],
      order: null,
      whole: true,
      sections: [
        {
          id: "finance-invoices",
          title: "Invoices",
          screen: "/billing/invoices",
          tasks: [],
        },
      ],
    },
  ],
  videos: [],
  ask: true,
  meaning: true,
};

const MOMENT: HelpMoment = {
  slug: "fin-1-invoices",
  title: "Invoicing",
  at: 74,
  time: "01:14",
  chapter: { n: 2, title: "Raising an Invoice" },
  line: "Press New Invoice, then pick the client.",
  lang: "en",
  route: "/billing/invoices",
  score: 1,
};

const FINANCE: HelpChapter = {
  slug: "finance",
  title: "Finance",
  summary: "Journals and invoices.",
  area: "billing",
  areas: [],
  order: null,
  whole: true,
  intro: [],
  sections: [
    {
      kind: "section",
      id: "finance-invoices",
      title: "Invoices",
      screen: "/billing/invoices",
      blocks: [
        {
          kind: "task",
          id: "send-invoice",
          title: "Send an Invoice",
          blocks: [
            {
              kind: "para",
              inlines: [{ t: "text", v: "Bills to clients." }],
            },
          ],
        },
      ],
    },
  ],
  moments: [MOMENT],
};

beforeEach(() => {
  window.scrollTo = vi.fn() as never;
  Element.prototype.scrollIntoView = vi.fn();
  vi.mocked(api.getContents).mockResolvedValue(CONTENTS);
  vi.mocked(api.getChapter).mockResolvedValue(FINANCE);
});

describe("an article on a computer: three columns", () => {
  it("keeps the articles of its module on the left, the one being read marked", async () => {
    render(<At url="/help?chapter=finance" />);
    const left = await screen.findByRole("navigation", { name: "Billing" });
    expect(within(left).getByRole("link", { name: "Billing" })).toHaveAttribute(
      "href",
      "/help?family=transact&module=billing",
    );
    expect(within(left).getByRole("link", { name: "Finance" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(api.getChapter).toHaveBeenCalledWith(
      "finance",
      "en",
      expect.anything(),
    );
  });

  it("puts On This Page and the article's video moments on the right, each moment opening the player", async () => {
    render(<At url="/help?chapter=finance" />);
    await screen.findByRole("heading", { level: 2, name: "Invoices" });
    const lists = screen.getAllByRole("navigation", { name: "On This Page" });
    const right = lists[lists.length - 1];
    expect(
      within(right)
        .getAllByRole("link")
        .map((a) => a.getAttribute("href")),
    ).toEqual(["#finance-invoices", "#send-invoice"]);
    const moments = screen.getByRole("region", { name: "Video Moments" });
    expect(
      within(moments).getByRole("link", { name: /Invoicing · 01:14/ }),
    ).toHaveAttribute("href", "/help/videos/fin-1-invoices?t=74");
  });

  it("gives a phone, which has neither, On This Page over the text", async () => {
    render(<At url="/help?chapter=finance" />);
    const text = await screen.findByRole("heading", { level: 2, name: "Invoices" });
    const [box] = screen.getAllByRole("navigation", { name: "On This Page" });
    expect(box.compareDocumentPosition(text) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe("the home on a computer", () => {
  it("keeps a phone's order while typing (the answer, the sections, then the moments) for the grid to place", async () => {
    vi.mocked(api.searchHelp).mockResolvedValue({
      results: [
        {
          id: "send-invoice",
          kind: "task",
          title: "Send an Invoice",
          chapter: "finance",
          chapterTitle: "Finance",
          section: { id: "finance-invoices", title: "Invoices" },
          step: null,
          text: null,
          score: 1,
        },
      ],
      total: 1,
      offset: 0,
      limit: 20,
      moments: [MOMENT],
      meaning: false,
    } as never);
    vi.mocked(api.askHelp).mockResolvedValue({
      answer: {
        sentences: [{ text: "Open Finance · Invoices.", cites: [1] }],
        sources: [
          {
            n: 1,
            kind: "task",
            title: "Send an Invoice",
            detail: "Finance · Invoices",
            href: "/help?id=send-invoice",
          },
        ],
      },
    });
    render(<At url="/help" />);
    await userEvent.type(
      await screen.findByRole("searchbox", { name: "Search Help" }),
      "send an invoice{Enter}",
    );
    const answer = await screen.findByRole("status", { name: "Answer" });
    const section = await screen.findByRole("link", {
      name: /^Send an Invoice\s*Finance · Invoices$/,
    });
    const moments = screen.getByRole("region", { name: "Video Moments" });
    const before = (a: Element, b: Element) =>
      Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(before(answer, section)).toBe(true);
    expect(before(section, moments)).toBe(true);
  });
});
