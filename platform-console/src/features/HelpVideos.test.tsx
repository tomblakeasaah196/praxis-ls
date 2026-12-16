import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { ToastProvider } from "@/components/Toast";
import { helpVideos, type HelpVideoFolder, type HelpVideoRow } from "@/lib/api";
import { HelpVideos } from "./HelpVideos";

/**
 * Help Videos in folders (doc/HELP_CENTER.md §7.5, owner 16/12/2026): Getting
 * Started, then the families, then their modules, empty ones marked No Videos
 * Yet; a module opens on its videos' files; Search Videos finds a module or a
 * video in folders not opened. Only the network is replaced.
 */
vi.mock("@/lib/api", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/api")>();
  return { ...real, helpVideos: { ...real.helpVideos, list: vi.fn(), folders: vi.fn() }, can: () => true };
});
const mockList = vi.mocked(helpVideos.list);
const mockFolders = vi.mocked(helpVideos.folders);

const row = (slug: string, en: string, chapters: string[] = []): HelpVideoRow => ({
  slug,
  title: { en, fr: en },
  series: null,
  part: null,
  parts: null,
  duration: 120,
  audience: null,
  routes: ["/"],
  chapters: chapters.length,
  chapter_titles: chapters.map((c) => ({ en: c, fr: c })),
  cues: 3,
  files: null,
  state: "none",
  uploading: false,
  file: null,
  published_at: null,
});

const ROWS = [
  row("p2-secure-sign-in", "Secure Sign In", ["Passkeys", "Quick PIN"]),
  row("mt1-control-tower", "Control Tower Tour"),
  row("mt2-support", "Report a Problem"),
  row("ws1-your-day", "Your Day"),
];
const FOLDERS: HelpVideoFolder[] = [
  { key: "start", label: "Getting Started", modules: [{ key: "start", label: "Getting Started", slugs: ["p2-secure-sign-in"] }] },
  {
    key: "monitor",
    label: "Monitor",
    modules: [
      { key: "tower", label: "Control Tower", slugs: ["mt1-control-tower"] },
      { key: "workspace", label: "My Workspace", slugs: ["ws1-your-day", "p2-secure-sign-in"] },
      { key: "support", label: "Support & Feedback", slugs: ["mt2-support"] },
    ],
  },
  { key: "fulfill", label: "Fulfil", modules: [{ key: "operations", label: "Operations", slugs: [] }] },
];

function renderAt(path: string) {
  mockList.mockResolvedValue(ROWS);
  mockFolders.mockResolvedValue(FOLDERS);
  return render(
    <ToastProvider>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/help-videos" element={<HelpVideos />} />
        </Routes>
      </MemoryRouter>
    </ToastProvider>,
  );
}

beforeEach(() => {
  mockList.mockReset();
  mockFolders.mockReset();
});
afterEach(cleanup);

describe("Help Videos, in folders", () => {
  it("opens on Getting Started and the families, an empty one marked No Videos Yet", async () => {
    renderAt("/help-videos");
    const folders = await screen.findByRole("list", { name: "Folders" });
    const names = within(folders).getAllByRole("link").map((a) => a.textContent);
    expect(names).toEqual(["Getting Started1 Video", "Monitor4 Videos", "FulfilNo Videos Yet"]);
  });

  it("opens a family on its modules, and a module on its videos' files", async () => {
    const user = userEvent.setup();
    renderAt("/help-videos");
    await user.click(await screen.findByRole("link", { name: /Monitor/ }));
    const modules = await screen.findByRole("list", { name: "Modules" });
    expect(within(modules).getAllByRole("link").map((a) => a.textContent)).toEqual([
      "Control Tower1 Video",
      "My Workspace2 Videos",
      "Support & Feedback1 Video",
    ]);
    await user.click(within(modules).getByRole("link", { name: /My Workspace/ }));
    const table = await screen.findByRole("table");
    // The sign-in video explains two modules and is in each.
    expect(within(table).getByText("Secure Sign In")).toBeTruthy();
    expect(within(table).getByText("Your Day")).toBeTruthy();
    const trail = screen.getByRole("navigation", { name: "Folders" });
    expect(within(trail).getByRole("link", { name: "Monitor" })).toBeTruthy();
    expect(within(trail).getByText("My Workspace").getAttribute("aria-current")).toBe("page");
  });

  it("finds a module and a video in folders not opened, with a typo, each with its place", async () => {
    const user = userEvent.setup();
    renderAt("/help-videos");
    await user.type(await screen.findByRole("searchbox", { name: "Search Videos" }), "suport");
    expect(await screen.findByRole("link", { name: "Monitor · Support & Feedback" })).toBeTruthy();
    const table = within(screen.getByRole("region", { name: "Videos" })).getByRole("table");
    expect(within(table).getByText("Report a Problem")).toBeTruthy();
    expect(within(table).getByText("Monitor · Support & Feedback")).toBeTruthy();
  });

  it("finds a video by one of its chapters, and says so when nothing matches", async () => {
    const user = userEvent.setup();
    renderAt("/help-videos");
    const box = await screen.findByRole("searchbox", { name: "Search Videos" });
    await user.type(box, "passkey");
    expect(await screen.findByText("Secure Sign In")).toBeTruthy();
    expect(screen.getByText("Getting Started, Monitor · My Workspace")).toBeTruthy();
    await user.clear(box);
    await user.type(box, "payroll");
    expect(await screen.findByText("No video matches this search.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Clear Search" }));
    expect(await screen.findByRole("list", { name: "Folders" })).toBeTruthy();
  });
});
