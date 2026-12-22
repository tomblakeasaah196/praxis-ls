/**
 * The articles in folders (doc/HELP_CENTER.md §5.5, JBS Praxis 22/12/2026):
 * two tabs, each with its own folders; a topic in Topics AND in each module it
 * covers; a long article one part at a time.
 *
 * What the pages do is pinned here over a small guide. How the REAL guide files
 * itself, for three real roles in both languages, is article-filing.test.ts.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { buildRibbon } from "@/app/layout/ribbon-model";
import seed from "@/app/layout/seed-access.fixture.json";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";
import type { NavAccess } from "@/lib/nav-access";
import type { HelpChapter, HelpContents } from "./help-api";
import { buildArticleFolders, insideFamily, type Chapter } from "./article-folders";
import { articleSteps } from "./article-steps";

vi.mock("./help-api", async (orig) => {
  const real = await orig<typeof import("./help-api")>();
  return { ...real, getContents: vi.fn(), getChapter: vi.fn(), searchHelp: vi.fn(), askHelp: vi.fn() };
});
import * as api from "./help-api";
import { HelpPage } from "./help-page";

const CEO: NavAccess = { ...(seed.CEO as unknown as NavAccess), version: "CEO" };

const part = (id: string, title: string, on: string | null = null, tasks: [string, string][] = []) => ({
  id,
  title,
  screen: on,
  tasks: tasks.map(([tid, t]) => ({ id: tid, title: t })),
});
const chapter = (over: Partial<Chapter> & Pick<Chapter, "slug" | "title" | "sections">): Chapter => ({
  summary: `${over.title} in one line.`,
  area: null,
  areas: [],
  order: null,
  whole: false,
  ...over,
});
const START = chapter({
  slug: "getting-started",
  title: "Getting Started",
  order: 0,
  sections: [part("gs-sign-in", "Sign In", "/login"), part("gs-search", "Search With ⌘K")],
});
const TOWER = chapter({
  slug: "control-tower",
  title: "Control Tower",
  area: "tower",
  sections: [part("ct-map", "Live Shipment Map", "/")],
});
const WORKSPACE = chapter({
  slug: "my-workspace",
  title: "My Workspace",
  area: "workspace",
  sections: [
    part("ws-today", "Today", "/workspace/today"),
    part("ws-tasks", "Tasks", "/workspace/tasks", [["ws-new-task", "Create a Task"], ["ws-repeat", "Repeat a Task"]]),
    part("ws-calendar", "Calendar", "/workspace/calendar"),
  ],
});
const TIME = chapter({
  slug: "hr-time",
  title: "People & HR · Time and Conduct",
  area: "hr",
  sections: [part("time-leave", "Leave", "/hr/leave")],
});
const PEOPLE = chapter({
  slug: "hr-people",
  title: "People & HR · Your People",
  area: "hr",
  sections: [part("people-employees", "Employees", "/hr/employees"), part("people-contracts", "Contracts", "/hr/employees?view=contracts")],
});
const LAW = chapter({
  slug: "finance-law-rates",
  title: "Updating Rates for a New Finance Law",
  areas: ["hr", "master"],
  whole: true,
  sections: [part("rates-where", "Where the Rates Are"), part("rates-enter", "Enter a New Rate", null, [["rates-percentage", "Change a Percentage"]])],
});
const CONTENTS: HelpContents = {
  chapters: [START, TOWER, WORKSPACE, TIME, PEOPLE, LAW],
  videos: [],
  ask: false,
  meaning: false,
};

/** An article's words: a line per section, and per task two steps and the moment that shows it. */
const wordsOf = (c: Chapter): HelpChapter => ({
  ...c,
  lang: "en",
  intro: [{ kind: "para", inlines: [{ t: "text", v: `What ${c.title} is for.` }] }],
  moments: [],
  sections: c.sections.map((s) => ({
    kind: "section",
    id: s.id,
    title: s.title,
    screen: s.screen,
    blocks: [
      { kind: "para", inlines: [{ t: "text", v: `About ${s.title}.` }] },
      ...s.tasks.map((t) => ({
        kind: "task" as const,
        id: t.id,
        title: t.title,
        blocks: [
          {
            kind: "steps" as const,
            items: [1, 2].map((n) => ({ n, inlines: [{ t: "text" as const, v: `${t.title}, step ${n}.` }], blocks: [] })),
          },
          {
            kind: "para" as const,
            inlines: [{ t: "video" as const, slug: "ws1-your-day", at: 115, text: [{ t: "text" as const, v: `Watch: ${t.title}` }] }],
          },
        ],
      })),
    ],
  })),
});

const page = (at: string, client: QueryClient) => (
  <QueryClientProvider client={client}>
    <MemoryRouter initialEntries={[at]}>
      <ShellContext.Provider
        value={{
          access: CEO,
          ready: true,
          resolved: true,
          prefs: EMPTY_SHELL_PREFS,
          setPrefs: () => {},
          grantNotice: null,
          dismissGrantNotice: () => {},
        }}
      >
        <main id="main-content">
          <HelpPage />
        </main>
      </ShellContext.Provider>
    </MemoryRouter>
  </QueryClientProvider>
);
const fresh = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
const open = (at: string) => render(page(at, fresh()));

const hrefs = (el: HTMLElement) =>
  within(el)
    .queryAllByRole("link")
    .map((a) => a.getAttribute("href"));
const trail = () => screen.getByRole("navigation", { name: "Breadcrumb" });

/** The contents, held back until the test lets them arrive. */
function heldContents() {
  let arrive: (c: HelpContents) => void = () => {};
  vi.mocked(api.getContents).mockReturnValue(new Promise((r) => (arrive = r)));
  return () => arrive(CONTENTS);
}

beforeEach(() => {
  vi.clearAllMocks();
  Element.prototype.scrollIntoView = vi.fn();
  vi.mocked(api.getContents).mockResolvedValue(CONTENTS);
  vi.mocked(api.getChapter).mockImplementation(async (slug) => wordsOf(CONTENTS.chapters.find((c) => c.slug === slug)!));
});

describe("the front page", () => {
  it("is the folders under two tabs, and not the articles' sections one after another", async () => {
    open("/help");
    const folders = await screen.findByRole("list", { name: "Folders" });
    expect(hrefs(folders)).toEqual([
      "/help?family=start",
      "/help?family=monitor",
      "/help?family=configure",
      "/help?family=empower",
      "/help?family=topics",
    ]);
    const monitor = within(folders).getByRole("link", { name: /Monitor/ });
    expect(monitor).toHaveTextContent("4 Articles");
    expect(monitor).toHaveTextContent("Control Tower · My Workspace");
    const tabs = screen.getByRole("navigation", { name: "Help Center" });
    expect(within(tabs).getByRole("link", { name: "Articles" })).toHaveAttribute("aria-current", "page");
    expect(within(tabs).getByRole("link", { name: "Videos" })).toHaveAttribute("href", "/help/videos");
    expect(screen.queryByRole("link", { name: "Today" })).toBeNull();
  });

  it("is drawn whole before the contents arrive, never as a title over a spinner", async () => {
    const arrive = heldContents();
    open("/help");
    expect(screen.getByRole("heading", { level: 1, name: "Help Center" })).toBeInTheDocument();
    expect(screen.getByRole("searchbox", { name: "Search Help" })).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "Help Center" })).toBeInTheDocument();
    expect(screen.getByRole("status", { name: "Loading the articles" })).toBeInTheDocument();
    arrive();
    expect(await screen.findByRole("list", { name: "Folders" })).toBeInTheDocument();
  });

  it("shows the folders at once the second time, without asking again", async () => {
    const client = fresh();
    const first = render(page("/help", client));
    await screen.findByRole("list", { name: "Folders" });
    first.unmount();
    render(page("/help", client));
    expect(screen.getByRole("list", { name: "Folders" })).toBeInTheDocument();
    expect(api.getContents).toHaveBeenCalledTimes(1);
  });

  it("says so when an address names something that is not the reader's, and still offers the folders", async () => {
    open("/help?chapter=payroll-secrets");
    expect(await screen.findByText("That part of Help is not available to you.")).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Folders" })).toBeInTheDocument();
  });
});

describe("a folder", () => {
  it("opens a family on its modules, and a module with one long article on its parts, its introduction after them", async () => {
    const user = userEvent.setup();
    open("/help");
    await user.click(await screen.findByRole("link", { name: /Monitor/ }));
    const modules = await screen.findByRole("list", { name: "Modules" });
    await user.click(within(modules).getByRole("link", { name: /My Workspace/ }));
    const parts = await screen.findByRole("list", { name: "Articles" });
    expect(hrefs(parts)).toEqual(["/help?id=ws-today", "/help?id=ws-tasks", "/help?id=ws-calendar"]);
    const intro = await screen.findByText("What My Workspace is for.");
    expect(parts.compareDocumentPosition(intro) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(hrefs(trail())).toEqual(["/help", "/help?family=monitor"]);
    expect(within(trail()).getByText("My Workspace")).toHaveAttribute("aria-current", "page");
  });

  it("opens a family of one module straight on that module", async () => {
    open("/help?family=empower");
    expect(await screen.findByRole("heading", { level: 2, name: "People & HR" })).toBeInTheDocument();
    // The family is named, and leads nowhere new.
    expect(hrefs(trail())).toEqual(["/help"]);
    expect(trail()).toHaveTextContent("Articles›Empower›People & HR");
  });

  it("gives each of a module's articles a card in the order of its tabs, a topic among them", async () => {
    open("/help?family=empower&module=hr");
    const cards = await screen.findAllByRole("heading", { level: 3 });
    expect(cards.map((h) => h.textContent)).toEqual(["Your People", "Time and Conduct", "Updating Rates for a New Finance Law"]);
    expect(screen.getByRole("link", { name: "Employees" })).toHaveAttribute("href", "/help?id=people-employees");
    expect(screen.getByRole("link", { name: "Updating Rates for a New Finance Law" })).toHaveAttribute(
      "href",
      "/help?chapter=finance-law-rates",
    );
    // It opens whole, so its sections are not pages of their own.
    expect(screen.queryByRole("link", { name: "Enter a New Rate" })).toBeNull();
  });

  it("names on its tile what is inside it", () => {
    const folders = buildArticleFolders(CONTENTS.chapters, buildRibbon(CEO), "en");
    expect(folders.map((f) => [f.label, insideFamily(f)])).toEqual([
      ["Getting Started", ["Sign In", "Search With ⌘K"]],
      ["Monitor", ["Control Tower", "My Workspace"]],
      ["Configure", ["Master Data"]],
      ["Empower", ["People & HR"]],
      ["Topics", ["Updating Rates for a New Finance Law"]],
    ]);
  });
});

describe("an article", () => {
  it("opens one part of a long one, with the part before and the part after", async () => {
    const user = userEvent.setup();
    open("/help?id=ws-tasks");
    expect(await screen.findByRole("heading", { level: 1, name: "Tasks" })).toBeInTheDocument();
    expect(await screen.findByText("About Tasks.")).toBeInTheDocument();
    expect(screen.queryByText("About Today.")).toBeNull();
    // The page is the part, so its tasks are the next level of heading down.
    expect(screen.getByRole("heading", { level: 2, name: "Create a Task" })).toBeInTheDocument();
    expect(trail()).toHaveTextContent("Articles›Monitor›My Workspace›Tasks");
    const turn = screen.getByRole("navigation", { name: "Previous and Next" });
    expect(hrefs(turn)).toEqual(["/help?id=ws-today", "/help?id=ws-calendar"]);

    const main = document.getElementById("main-content")!;
    main.scrollTop = 900;
    await user.click(within(turn).getByRole("link", { name: /Calendar/ }));
    expect(await screen.findByRole("heading", { level: 1, name: "Calendar" })).toBeInTheDocument();
    // The next part is read from its top, and from what was already fetched.
    expect(main.scrollTop).toBe(0);
    expect(api.getChapter).toHaveBeenCalledTimes(1);
    expect(hrefs(screen.getByRole("navigation", { name: "Previous and Next" }))).toEqual(["/help?id=ws-tasks"]);
  });

  it("opens a task in the part that holds it, at the reader's own step", async () => {
    open("/help?id=ws-new-task&step=2");
    expect(await screen.findByRole("heading", { level: 1, name: "Tasks" })).toBeInTheDocument();
    await waitFor(() => expect(document.getElementById("ws-new-task-step-2")).toHaveAttribute("aria-current", "step"));
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
  });

  it("lists beside it the part's tasks and the video moments its own text points to", async () => {
    open("/help?id=ws-tasks");
    await screen.findByText("About Tasks.");
    for (const onPage of screen.getAllByRole("navigation", { name: "On This Page" })) {
      expect(hrefs(onPage)).toEqual(["#ws-new-task", "#ws-repeat"]);
    }
    const moments = screen.getByRole("region", { name: "Video Moments" });
    expect(hrefs(moments)).toEqual(["/help/videos/ws1-your-day?t=115"]);
    expect(moments).toHaveTextContent("Watch: Create a Task01:55");
  });

  it("keeps its module's articles beside it, the part being read marked", async () => {
    open("/help?id=people-contracts");
    const rail = await screen.findByRole("navigation", { name: "People & HR" });
    expect(within(rail).getByRole("link", { name: "Contracts" })).toHaveAttribute("aria-current", "page");
    expect(within(rail).getByRole("link", { name: "Time and Conduct" })).toHaveAttribute("href", "/help?chapter=hr-time");
    // Only the article being read is open on its parts.
    expect(within(rail).queryByRole("link", { name: "Leave" })).toBeNull();
  });

  it("opens a short one whole, at the section or task asked for", async () => {
    const { unmount } = open("/help?chapter=finance-law-rates");
    expect(await screen.findByRole("heading", { level: 1, name: "Updating Rates for a New Finance Law" })).toBeInTheDocument();
    expect(await screen.findByText("About Where the Rates Are.")).toBeInTheDocument();
    expect(screen.getByText("About Enter a New Rate.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 3, name: "Change a Percentage" })).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Previous and Next" })).toBeNull();
    expect(trail()).toHaveTextContent("Articles›Topics›Updating Rates for a New Finance Law");
    unmount();
    open("/help?id=rates-percentage");
    expect(await screen.findByText("About Where the Rates Are.")).toBeInTheDocument();
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
  });

  it("opens a long one named by its chapter on the list of its parts", async () => {
    open("/help?chapter=hr-people");
    expect(await screen.findByRole("heading", { level: 2, name: "Your People" })).toBeInTheDocument();
    expect(hrefs(screen.getByRole("list", { name: "Articles" }))).toEqual(["/help?id=people-employees", "/help?id=people-contracts"]);
    expect(trail()).toHaveTextContent("Articles›Empower›People & HR›Your People");
  });

  it("shows the shape of an article, and never the folders, while a link into one waits for the contents", async () => {
    const arrive = heldContents();
    open("/help?id=ws-tasks");
    expect(screen.getByRole("status", { name: "Loading the article" })).toBeInTheDocument();
    expect(screen.queryByRole("searchbox")).toBeNull();
    arrive();
    expect(await screen.findByRole("heading", { level: 1, name: "Tasks" })).toBeInTheDocument();
  });

  it("is found again by the trail alone when it is in no folder of the reader's", () => {
    expect(articleSteps(null, LAW).map((s) => s.label)).toEqual(["Articles", "Updating Rates for a New Finance Law"]);
  });
});
