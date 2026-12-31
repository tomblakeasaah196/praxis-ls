/**
 * The trail against a router whose pages arrive late.
 *
 * Every page of this app is its own piece of code, and the router moves in a
 * transition, so a first visit on a slow line is drawn, thrown away and drawn
 * again. The trail lost the visit in between: Back stayed grey, or named one
 * page and opened another (31/12/2026). `nav-arrows.test.tsx` could not see it,
 * its pages being in hand. Here they are not.
 *
 * `BrowserRouter` for the reason given there: the trail is anchored on
 * `window.history.state`.
 */
import * as React from "react";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { BrowserRouter, Outlet, Route, Routes, useNavigate, useSearchParams } from "react-router-dom";
import { beforeEach, describe, expect, it } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { SectionTabs } from "@/components/ui/section-tabs";
import { useUrlTab } from "@/lib/use-url-tab";
import { tr } from "@/lib/i18n";
import i18n from "@/lib/i18n";
import { NavTrailProvider } from "./nav-trail-provider";
import { NavArrows } from "./nav-arrows";
import { useLeavePage, useNavTrail, useRecordParam, useTrailTitle } from "./nav-trail-context";

let go: ReturnType<typeof useNavigate>;
let refresh: () => void;

function Shell() {
  go = useNavigate();
  const [, bump] = React.useReducer((n: number) => n + 1, 0);
  refresh = bump;
  const { trail } = useNavTrail();
  return (
    <>
      <NavArrows />
      <output>{trail.entries.map((e, i) => (i === trail.at ? `[${e.url}]` : e.url)).join(" ")}</output>
      <React.Suspense fallback={<i>loading</i>}>
        <Outlet />
      </React.Suspense>
    </>
  );
}

/** A page whose code is still on its way until `arrive()`. */
function latePage(text: string, Page: React.ComponentType = () => <h1>{text}</h1>) {
  let give!: (m: { default: React.ComponentType }) => void;
  const Late = React.lazy(() => new Promise<{ default: React.ComponentType }>((done) => (give = done)));
  return { page: <Late />, arrive: () => act(async () => give({ default: Page })) };
}

const app = (pages: Record<string, React.ReactNode>, owner = "ada") => (
  <BrowserRouter future={{ v7_startTransition: true }}>
    <TooltipProvider>
      <Routes>
        <Route
          element={
            <NavTrailProvider owner={owner}>
              <Shell />
            </NavTrailProvider>
          }
        >
          {Object.entries(pages).map(([path, page]) => (
            <Route key={path} path={path} element={page} />
          ))}
        </Route>
      </Routes>
    </TooltipProvider>
  </BrowserRouter>
);

const trail = () => screen.getByRole("status").textContent;
/** The pair stands first in the shell, whatever the language calls it. */
const back = () => screen.getAllByRole("button")[0];
const forward = () => screen.getAllByRole("button")[1];
const lit = (arrow: HTMLElement) => arrow.getAttribute("aria-disabled") === "false";
const open = (to: string) => act(async () => go(to));
const press = async (name: string | RegExp) => {
  await userEvent.click(screen.getByRole("button", { name }));
};
/** jsdom moves through its history a moment later. */
const at = (address: string) =>
  waitFor(() => expect(window.location.pathname + window.location.search).toBe(address));

beforeEach(async () => {
  window.sessionStorage.clear();
  window.history.replaceState(null, "", "/workspace");
  await i18n.changeLanguage("en");
});

describe("every page is remembered", () => {
  it("one whose code arrives late", async () => {
    const tasks = latePage("Tasks page");
    render(app({ "/workspace": <h1>Today page</h1>, "/workspace/tasks": tasks.page }));
    await open("/workspace/tasks");
    expect(screen.getByText("Today page")).toBeTruthy();
    // Not there yet, so not a step yet: the arrow speaks for the page on screen.
    expect(trail()).toBe("[/workspace]");

    await tasks.arrive();
    expect(screen.getByText("Tasks page")).toBeTruthy();
    expect(trail()).toBe("/workspace [/workspace/tasks]");
    expect(lit(back())).toBe(true);
  });

  it("one whose opening is interrupted by something urgent", async () => {
    const tasks = latePage("Tasks page");
    render(app({ "/workspace": <h1>Today page</h1>, "/workspace/tasks": tasks.page }));
    await open("/workspace/tasks");
    await act(async () => refresh());
    await act(async () => refresh());
    expect(trail()).toBe("[/workspace]");
    await tasks.arrive();
    expect(trail()).toBe("/workspace [/workspace/tasks]");
  });

  it("three in a row, each arriving late", async () => {
    const pages = { notifications: latePage("N"), tasks: latePage("T"), calendar: latePage("C") };
    render(
      app({
        "/workspace": <h1>Today page</h1>,
        "/workspace/notifications": pages.notifications.page,
        "/workspace/tasks": pages.tasks.page,
        "/workspace/calendar": pages.calendar.page,
      }),
    );
    for (const [name, page] of Object.entries(pages)) {
      await open(`/workspace/${name}`);
      await page.arrive();
    }
    expect(trail()).toBe("/workspace /workspace/notifications /workspace/tasks [/workspace/calendar]");
    await press(/^Back/);
    await at("/workspace/tasks");
  });

  it("under StrictMode, once each", async () => {
    const tasks = latePage("Tasks page");
    render(<React.StrictMode>{app({ "/workspace": <h1>Today page</h1>, "/workspace/tasks": tasks.page })}</React.StrictMode>);
    await open("/workspace/tasks");
    await tasks.arrive();
    expect(trail()).toBe("/workspace [/workspace/tasks]");
  });
});

describe("the arrow opens the page it names", () => {
  it("after two quick presses, when the first page never got as far as the screen", async () => {
    const [tasks, calendar] = [latePage("Tasks page"), latePage("Calendar page")];
    render(
      app({ "/workspace": <h1>Today page</h1>, "/workspace/tasks": tasks.page, "/workspace/calendar": calendar.page }),
    );
    await act(async () => {
      go("/workspace/tasks");
      go("/workspace/calendar");
    });
    await calendar.arrive();
    expect(screen.getByText("Calendar page")).toBeTruthy();
    // Never given the place of the page after it.
    const stored = JSON.parse(window.sessionStorage.getItem("praxis.navTrail.v1")!) as { entries: { idx: number; url: string }[] };
    expect(stored.entries.find((e) => e.url === "/workspace/calendar")?.idx).toBe(2);

    expect(back().getAttribute("aria-label")).toBe("Back: My Workspace");
    await press(/^Back/);
    await at("/workspace");
  });

  it("with the first of two late pages seen on the way", async () => {
    const [tasks, calendar] = [latePage("Tasks page"), latePage("Calendar page")];
    render(
      app({ "/workspace": <h1>Today page</h1>, "/workspace/tasks": tasks.page, "/workspace/calendar": calendar.page }),
    );
    await open("/workspace/tasks");
    await open("/workspace/calendar");
    await calendar.arrive();
    await tasks.arrive();
    const named = back().getAttribute("aria-label");
    await press(/^Back/);
    await at(named === "Back: My Workspace · Tasks" ? "/workspace/tasks" : "/workspace");
  });

  it("from the held list, across a gap", async () => {
    const pages = Object.fromEntries(["/workspace", "/a", "/b", "/c"].map((p) => [p, <h1 key={p}>{p}</h1>]));
    render(app(pages));
    await act(async () => {
      go("/a");
      go("/b");
    });
    await open("/c");
    expect(trail()).toBe("/workspace /b [/c]");
    await userEvent.pointer({ keys: "[MouseRight]", target: back() });
    const rows = within(await screen.findByRole("menu")).getAllByRole("menuitem");
    expect(rows).toHaveLength(2);
    await userEvent.click(rows[1]);
    await at("/workspace");
  });

  it("while the next page is still on its way", async () => {
    const late = latePage("Late page");
    render(app({ "/workspace": <h1>Today page</h1>, "/a": <h1>A</h1>, "/late": late.page }));
    await open("/a");
    await open("/late");
    // /a is on screen and /workspace is named: two real steps from here.
    await press(/^Back/);
    await at("/workspace");
  });

  it("and greys Forward once a page that never showed has replaced what was ahead", async () => {
    const late = latePage("Late page");
    render(app({ "/workspace": <h1>Today page</h1>, "/a": <h1>A</h1>, "/late": late.page }));
    await open("/a");
    await press(/^Back/);
    await at("/workspace");
    await waitFor(() => expect(lit(forward())).toBe(true));
    await open("/late");
    await act(async () => window.history.back());
    await at("/workspace");
    await waitFor(() => expect(forward().getAttribute("aria-label")).not.toMatch(/: A$/));
  });
});

const TABS = ["inbox", "preferences", "rules"] as const;
const LABELS = { inbox: "Inbox", preferences: "Preferences", rules: "Rules" };

function TabbedPage() {
  const [tab, setTab] = useUrlTab(TABS, "inbox");
  const [, setParams] = useSearchParams();
  const leave = useLeavePage("/home");
  return (
    <>
      <SectionTabs label="Sections" value={tab} onChange={setTab} tabs={TABS.map((v) => ({ value: v, label: tr(LABELS[v]) }))} />
      <button
        type="button"
        onClick={() =>
          setParams(
            (p) => {
              p.set("q", "customs");
              return p;
            },
            { replace: true },
          )
        }
      >
        Filter
      </button>
      <button type="button" onClick={() => setTab("rules", { replace: true })}>
        Corrected by the app
      </button>
      <button type="button" onClick={leave}>
        Leave
      </button>
    </>
  );
}

describe("a pressed tab is a step", () => {
  const pages = { "/workspace": <h1>Today page</h1>, "/workspace/notifications": <TabbedPage />, "/home": <h1>Home</h1> };

  it("with the tab in its name, and Back goes to the tab before", async () => {
    render(app(pages));
    await open("/workspace/notifications");
    await press("Preferences");
    await at("/workspace/notifications?tab=preferences");
    await waitFor(() => expect(back().getAttribute("aria-label")).toBe("Back: My Workspace · Notifications · Inbox"));

    await press(/^Back/);
    await at("/workspace/notifications");
    await waitFor(() =>
      expect(forward().getAttribute("aria-label")).toBe("Forward: My Workspace · Notifications · Preferences"),
    );
  });

  it("in the language of the screen, also after it was changed", async () => {
    render(app(pages));
    await open("/workspace/notifications");
    await press("Preferences");
    await act(async () => void (await i18n.changeLanguage("fr")));
    expect(back().getAttribute("aria-label")).toContain(tr("Inbox"));
    expect(tr("Inbox")).not.toBe("Inbox");
  });

  it("but the tab already open is not, nor a filter, nor a tab the app sets", async () => {
    render(app(pages));
    await open("/workspace/notifications");
    const before = window.history.length;
    await press("Inbox");
    await press("Filter");
    await at("/workspace/notifications?q=customs");
    await press("Corrected by the app");
    await at("/workspace/notifications?q=customs&tab=rules");
    expect(window.history.length).toBe(before);
    await waitFor(() => expect(trail()).toBe("/workspace [/workspace/notifications?q=customs&tab=rules]"));
  });

  it("and the page is still left in one press", async () => {
    render(app(pages));
    await open("/workspace/notifications");
    for (const tab of ["Preferences", "Rules", "Inbox", "Preferences", "Rules"]) await press(tab);
    await press("Leave");
    await at("/workspace");
  });

  it("also when it was opened from a link, with nothing behind it", async () => {
    window.history.replaceState(null, "", "/workspace/notifications");
    render(app(pages));
    await press("Preferences");
    await press("Leave");
    await at("/home");
  });

  it("and a page whose other tab is a page of its own is left with it", async () => {
    const Paper = ({ other }: { other: string }) => (
      <button type="button" onClick={useLeavePage("/home", [other])}>
        Leave
      </button>
    );
    render(
      app({
        "/workspace": <h1>Today page</h1>,
        "/invoice/1": <Paper other="/bills/1" />,
        "/bills/1": <Paper other="/invoice/1" />,
      }),
    );
    for (const side of ["/invoice/1", "/bills/1", "/invoice/1", "/bills/1"]) await open(side);
    await press("Leave");
    await at("/workspace");
  });
});

const ROWS = [
  { id: "1", name: "Record One" },
  { id: "2", name: "Record Two" },
];

function ListWithRecord() {
  const { record, open: openRow, close } = useRecordParam(ROWS, (r) => r.id);
  useTrailTitle(record?.name);
  if (!record)
    return (
      <>
        {ROWS.map((r) => (
          <button key={r.id} type="button" onClick={() => openRow(r)}>
            {r.name}
          </button>
        ))}
      </>
    );
  return (
    <>
      <TabbedPage />
      <button type="button" onClick={close}>
        Close
      </button>
    </>
  );
}

describe("a record", () => {
  const pages = { "/workspace": <h1>Today page</h1>, "/files": <ListWithRecord /> };

  it("closes to its list in one press, after several tabs", async () => {
    render(app(pages));
    await open("/files");
    await press("Record One");
    for (const tab of ["Preferences", "Rules", "Inbox", "Preferences", "Rules"]) await press(tab);
    await press("Close");
    await at("/files");
    await waitFor(() => expect(back().getAttribute("aria-label")).toBe("Back: My Workspace"));
  });

  it("closes in one press when it came by a link too", async () => {
    render(app(pages));
    await open("/files?focus=1");
    await press("Preferences");
    await press("Close");
    await waitFor(() => expect(new URLSearchParams(window.location.search).has("focus")).toBe(false));
  });

  it("keeps its name on every one of its tabs, and after a filter", async () => {
    render(app(pages));
    await open("/files");
    await press("Record One");
    await press("Preferences");
    await press("Filter");
    await press("Rules");
    expect(back().getAttribute("aria-label")).toBe("Back: Record One · Preferences");
  });
});

describe("whose steps they are", () => {
  const pages = { "/workspace": <h1>Today page</h1>, "/a": <h1>A</h1> };

  it("are still there after a reload", async () => {
    const first = render(app(pages));
    await open("/a");
    first.unmount();
    render(app(pages));
    expect(trail()).toBe("/workspace [/a]");
    expect(lit(back())).toBe(true);
  });

  it("are not shown to the next person on the computer", async () => {
    const first = render(app(pages));
    await open("/a");
    first.unmount();
    render(app(pages, "ben"));
    expect(trail()).toBe("[/a]");
    expect(lit(back())).toBe(false);
    expect(window.sessionStorage.getItem("praxis.navTrail.v1")).not.toContain("/workspace");
  });

  it("start at the page in front of them if somebody else takes over a page still open", async () => {
    const view = render(app(pages));
    await open("/a");
    view.rerender(app(pages, "ben"));
    expect(trail()).toBe("[/a]");
  });
});
