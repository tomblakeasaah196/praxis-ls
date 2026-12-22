/**
 * The help videos in folders (doc/HELP_CENTER.md §7.5, JBS Praxis 16/12/2026):
 * Getting Started, then the families of the reader's own top bar, then their
 * modules, then the videos; a video in each module it explains; no folder for a
 * module the reader cannot open, and none that is empty for them; Search Videos
 * through every folder with the access editor's forgiving match.
 *
 * And the twin: the console places a module with `familyOfArea` in
 * @praxis/shared, the app with `buildRibbon`. Both run here over every area for
 * three real roles' access (the seed fixture) and must agree, so the console's
 * folders and the top bar cannot drift.
 */
import * as React from "react";
import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { routeAccess } from "@praxis/shared";
import { catalogueAccess, familyOfArea } from "@praxis/shared/guide/folders";
import registry from "@/app/screen-registry.json";
import areasSource from "@/app/layout/areas.ts?raw";
import { AREAS } from "@/app/layout/areas";
import { buildRibbon } from "@/app/layout/ribbon-model";
import seed from "@/app/layout/seed-access.fixture.json";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";
import type { NavAccess } from "@/lib/nav-access";
import type { LibraryVideo } from "./video-api";
import { buildFolders, folderLink, placeLine, placesOf, searchFolders } from "./video-folders";

vi.mock("./video-api", async (importOriginal) => {
  const real = await importOriginal<typeof import("./video-api")>();
  return { ...real, fetchLibrary: vi.fn() };
});
import { fetchLibrary } from "./video-api";
import { VideoLibraryPage } from "./video-library";

const model = routeAccess.buildRouteModel({ registry, areas: areasSource });
/** The areas as the shared rules parse them (the model's own type is opaque to the client). */
type ParsedArea = Parameters<typeof familyOfArea>[0];
const parsedAreas = (model as { areas: ParsedArea[] }).areas;
const roleOf = (k: "CEO" | "OPERATIONS" | "FINANCE"): NavAccess => ({ ...(seed[k] as unknown as NavAccess), version: k });

const video = (slug: string, en: string, modules: string[], chapters: string[] = []): LibraryVideo => ({
  slug,
  title: { en, fr: `${en} (fr)` },
  series: null,
  part: null,
  parts: null,
  duration: 90,
  chapters: chapters.map((c, i) => ({ n: i + 1, title: { en: c, fr: c }, start: i * 10 })),
  modules,
  poster: `/poster/${slug}`,
});

const VIDEOS = [
  video("p1-first-steps", "First Steps", ["start"]),
  video("p2-secure-sign-in", "Secure Sign In", ["start", "workspace"], ["Passkeys", "Quick PIN"]),
  video("mt1-control-tower", "Control Tower Tour", ["tower"]),
  video("mt2-support", "Report a Problem", ["support"]),
  video("ws1-your-day", "Your Day", ["workspace"]),
  video("ctl1-people", "People and Access", ["control"]),
];

describe("the folders", () => {
  it("open on Getting Started, then the reader's families in the top bar's order, empty ones left out", () => {
    const ceo = roleOf("CEO");
    const folders = buildFolders(VIDEOS, buildRibbon(ceo), "en");
    expect(folders.map((f) => f.label)).toEqual(["Getting Started", "Monitor", "Configure"]);
    expect(folders[0].flat).toBe(true);
    expect(folders[1].modules.map((m) => m.label)).toEqual(["Control Tower", "My Workspace", "Support & Feedback"]);
    expect(folders[2].modules.map((m) => m.label)).toEqual(["Control"]);
  });

  it("list a video in each module it explains", () => {
    const folders = buildFolders(VIDEOS, buildRibbon(roleOf("CEO")), "en");
    expect(placesOf(folders, "p2-secure-sign-in").map(placeLine)).toEqual(["Getting Started", "Monitor · My Workspace"]);
  });

  it("make no folder of a module the reader's top bar does not show", () => {
    const fin = roleOf("FINANCE");
    const shown = new Set(buildRibbon(fin).flatMap((f) => f.areas.map((a) => a.area.key)));
    const folders = buildFolders(VIDEOS, buildRibbon(fin), "en");
    const keys = folders.flatMap((f) => f.modules.map((m) => m.key));
    for (const k of keys) if (k !== "start") expect(shown.has(k)).toBe(true);
    if (!shown.has("control")) expect(keys).not.toContain("control");
  });

  it("read an answer that is not a list, or a video with no modules, as nothing to file", () => {
    const families = buildRibbon(roleOf("CEO"));
    expect(buildFolders({ items: [] } as unknown as LibraryVideo[], families, "en")).toEqual([]);
    const old = { ...VIDEOS[0], modules: undefined } as unknown as LibraryVideo;
    expect(buildFolders([old], families, "en")).toEqual([]);
  });

  it("speak the reader's language for Getting Started", () => {
    expect(buildFolders(VIDEOS, [], "fr")[0].label).toBe("Premiers pas");
  });

  it("open at an address the page reads", () => {
    expect(folderLink()).toBe("/help/videos");
    expect(folderLink("start", "start")).toBe("/help/videos?family=start");
    expect(folderLink("monitor", "support")).toBe("/help/videos?family=monitor&module=support");
  });
});

describe("Search Videos", () => {
  const folders = buildFolders(VIDEOS, buildRibbon(roleOf("CEO")), "en");

  it("finds a module by its name or its family's, with a typo, before the videos", () => {
    const found = searchFolders(folders, "suport");
    expect(found.modules.map(placeLine)).toEqual(["Monitor · Support & Feedback"]);
    expect(found.videos.map((v) => v.video.slug)).toEqual(["mt2-support"]);
    expect(searchFolders(folders, "monitor").modules.map((p) => p.module.label)).toEqual([
      "Control Tower",
      "My Workspace",
      "Support & Feedback",
    ]);
  });

  it("finds a video by its title in either language and by a chapter's name, once however many folders hold it", () => {
    expect(searchFolders(folders, "passkey").videos.map((v) => v.video.slug)).toEqual(["p2-secure-sign-in"]);
    expect(searchFolders(folders, "your day (fr)").videos.map((v) => v.video.slug)).toEqual(["ws1-your-day"]);
    const both = searchFolders(folders, "secure sign");
    expect(both.videos).toHaveLength(1);
    expect(both.videos[0].places.map(placeLine)).toEqual(["Getting Started", "Monitor · My Workspace"]);
  });

  it("finds nothing for a word no folder, title or chapter holds", () => {
    expect(searchFolders(folders, "payroll")).toEqual({ modules: [], videos: [] });
  });
});

describe("the console's family is the top bar's (twin)", () => {
  for (const k of ["CEO", "OPERATIONS", "FINANCE"] as const) {
    it(`places every area as buildRibbon does, for ${k}`, () => {
      const access = roleOf(k);
      const ribbon = new Map(buildRibbon(access).flatMap((f) => f.areas.map((a) => [a.area.key, f.key] as const)));
      for (const area of AREAS) {
        const parsed = parsedAreas.find((a) => a.key === area.key);
        expect(parsed).toBeDefined();
        expect([area.key, familyOfArea(parsed!, access, model)]).toEqual([area.key, ribbon.get(area.key) ?? null]);
      }
    });
  }

  it("reads the whole catalogue as a CEO's ribbon does", () => {
    const ceo = roleOf("CEO");
    const catalogue = ceo.groups.flatMap((g) => (ceo.byGroup?.[g] ?? []).map((m) => ({ module_key: m, group_key: g })));
    expect(catalogueAccess(catalogue)).toEqual({ groups: ceo.groups, byGroup: ceo.byGroup });
  });
});

function As({ at, children }: { at: string; children: React.ReactNode }) {
  const client = React.useMemo(() => new QueryClient({ defaultOptions: { queries: { retry: false } } }), []);
  return (
    <QueryClientProvider client={client}>
    <MemoryRouter initialEntries={[at]}>
      <ShellContext.Provider
        value={{
          access: roleOf("CEO"),
          ready: true,
          resolved: true,
          prefs: EMPTY_SHELL_PREFS,
          setPrefs: () => {},
          grantNotice: null,
          dismissGrantNotice: () => {},
        }}
      >
        <Routes>
          <Route path="*" element={children} />
        </Routes>
      </ShellContext.Provider>
    </MemoryRouter>
    </QueryClientProvider>
  );
}

describe("the library on screen", () => {
  it("opens on the folders, a family on its modules, a module on its videos", async () => {
    vi.mocked(fetchLibrary).mockResolvedValue(VIDEOS);
    const user = userEvent.setup();
    render(
      <As at="/help/videos">
        <VideoLibraryPage />
      </As>,
    );
    const folders = await screen.findByRole("list", { name: "Folders" });
    expect(within(folders).getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual([
      "/help/videos?family=start",
      "/help/videos?family=monitor",
      "/help/videos?family=configure",
    ]);
    expect(within(folders).getByRole("link", { name: /Monitor/ })).toHaveTextContent("4 Videos");

    await user.click(within(folders).getByRole("link", { name: /Monitor/ }));
    const modules = await screen.findByRole("list", { name: "Modules" });
    await user.click(within(modules).getByRole("link", { name: /My Workspace/ }));
    const videos = await screen.findByRole("list", { name: "Videos" });
    expect(within(videos).getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual([
      "/help/videos/p2-secure-sign-in",
      "/help/videos/ws1-your-day",
    ]);
    const trail = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(within(trail).getByRole("link", { name: "Monitor" })).toHaveAttribute("href", "/help/videos?family=monitor");
    expect(within(trail).getByText("My Workspace")).toHaveAttribute("aria-current", "page");
  });

  it("opens Getting Started straight onto its videos", async () => {
    vi.mocked(fetchLibrary).mockResolvedValue(VIDEOS);
    render(
      <As at="/help/videos?family=start">
        <VideoLibraryPage />
      </As>,
    );
    const videos = await screen.findByRole("list", { name: "Videos" });
    expect(within(videos).getAllByRole("link")).toHaveLength(2);
  });

  it("is the Videos tab, beside Articles, and a tile names what is in its folder", async () => {
    vi.mocked(fetchLibrary).mockResolvedValue(VIDEOS);
    render(
      <As at="/help/videos">
        <VideoLibraryPage />
      </As>,
    );
    const tabs = screen.getByRole("navigation", { name: "Help Center" });
    expect(within(tabs).getByRole("link", { name: "Videos" })).toHaveAttribute("aria-current", "page");
    expect(within(tabs).getByRole("link", { name: "Articles" })).toHaveAttribute("href", "/help");
    const folders = await screen.findByRole("list", { name: "Folders" });
    expect(within(folders).getByRole("link", { name: /Monitor/ })).toHaveTextContent(
      "Control Tower · My Workspace · Support & Feedback",
    );
    // Getting Started holds its videos directly, so it names them.
    expect(within(folders).getByRole("link", { name: /Getting Started/ })).toHaveTextContent("First Steps · Secure Sign In");
  });

  it("opens a family of one module straight on its videos", async () => {
    vi.mocked(fetchLibrary).mockResolvedValue(VIDEOS);
    render(
      <As at="/help/videos?family=configure">
        <VideoLibraryPage />
      </As>,
    );
    const videos = await screen.findByRole("list", { name: "Videos" });
    expect(within(videos).getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual(["/help/videos/ctl1-people"]);
    expect(screen.getByRole("navigation", { name: "Breadcrumb" })).toHaveTextContent("Videos›Configure›Control");
  });

  it("searches every folder from any of them, and Escape clears it", async () => {
    vi.mocked(fetchLibrary).mockResolvedValue(VIDEOS);
    const user = userEvent.setup();
    render(
      <As at="/help/videos">
        <VideoLibraryPage />
      </As>,
    );
    const box = await screen.findByRole("searchbox", { name: "Search Videos" });
    await user.type(box, "passkey");
    const hit = await screen.findByRole("link", { name: /Secure Sign In/ });
    expect(hit).toHaveAttribute("href", "/help/videos/p2-secure-sign-in");
    expect(hit).toHaveTextContent("Getting Started, Monitor · My Workspace");
    await user.type(box, "{Escape}");
    await waitFor(() => expect(screen.getByRole("list", { name: "Folders" })).toBeInTheDocument());
  });

  it("says so when nothing matches, and offers to clear the search", async () => {
    vi.mocked(fetchLibrary).mockResolvedValue(VIDEOS);
    const user = userEvent.setup();
    render(
      <As at="/help/videos">
        <VideoLibraryPage />
      </As>,
    );
    await user.type(await screen.findByRole("searchbox", { name: "Search Videos" }), "payroll");
    expect(await screen.findByText("No video matches this search.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Clear Search" }));
    expect(await screen.findByRole("list", { name: "Folders" })).toBeInTheDocument();
  });
});
