/**
 * Who watched a training video (MOD-81, owner request 16 Dec 2026). What is
 * worth guarding: only seconds the video plays count (a seek, a pause or a
 * hidden tab adds nothing, and skipping to the end is not reaching it); the
 * Viewers button is there for a reader holding MOD-81 and nobody else; the
 * panel lists viewers and the people who have not watched yet; and a reader's
 * own library marks what they watched and finished.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";
import type { NavAccess } from "@/lib/nav-access";
import { VideoPlayerPage } from "./video-player";
import { VideoLibraryPage } from "./video-library";
import { WatchCounter, watchedFmt } from "./video-api";

const VIDEO = {
  slug: "p2-support",
  title: { fr: "Support", en: "Support & Feedback" },
  series: null,
  part: null,
  parts: null,
  voice: "fr",
  duration: 200,
  chapters: [{ n: 1, title: { fr: "Bienvenue", en: "Welcome" }, start: 0, end: 200 }],
  cues: [{ start: 0, end: 8, chapter: 1, route: null, fr: "Bienvenue.", en: "Welcome." }],
  media: { video: "/v", captions: { en: "/en", fr: "/fr" }, poster: "/p", expires_in: 100 },
};

const VIEWERS = {
  slug: "p2-support",
  title: VIDEO.title,
  duration: 200,
  viewers: [
    {
      user_id: "a",
      name: "Brice Mbarga",
      avatar_ref: null,
      opens: 3,
      watched_seconds: 250,
      furthest_seconds: 190,
      finished: true,
      first_opened_at: "2026-12-14T09:00:00Z",
      last_seen_at: "2026-12-16T13:05:00Z",
    },
  ],
  not_watched: [{ user_id: "b", name: "Nadege Ewane", avatar_ref: null }],
};

function open(access: Partial<NavAccess>) {
  return renderScreen(
    <ShellContext.Provider
      value={{
        access: { modules: [], groups: [], byGroup: {}, isCeo: false, version: "v", ...access },
        ready: true,
        resolved: true,
        prefs: EMPTY_SHELL_PREFS,
        setPrefs: () => {},
        grantNotice: null,
        dismissGrantNotice: () => {},
      }}
    >
      <VideoPlayerPage />
    </ShellContext.Provider>,
    {
      path: "/help/videos/p2-support",
      pattern: "/help/videos/:slug",
      routes: { "/help/videos/p2-support": VIDEO, "/help/videos/p2-support/viewers": VIEWERS } as never,
    },
  );
}

beforeEach(() => {
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
});
afterEach(() => vi.restoreAllMocks());

describe("counting the seconds watched", () => {
  it("counts small steps forward while playing, and nothing else", () => {
    const c = new WatchCounter();
    c.tick(0, true);
    c.tick(1, true);
    c.tick(2, true);
    // Paused: the clock moves, the count does not.
    c.tick(3, false);
    c.tick(4, true);
    // A seek to the end is not watching it.
    c.tick(150, true);
    c.tick(151, true);
    expect(c.snapshot()).toEqual({ watched: 4, furthest: 151 });
  });

  it("starts a new run after a reset, so a seek back adds nothing", () => {
    const c = new WatchCounter();
    c.tick(10, true);
    c.tick(11, true);
    c.reset();
    c.tick(2, true);
    c.tick(3, true);
    expect(c.snapshot()).toEqual({ watched: 2, furthest: 11 });
  });

  it("reads as a person says it", () => {
    expect(watchedFmt(35)).toBe("35 s");
    expect(watchedFmt(247)).toBe("4 min 07 s");
    expect(watchedFmt(3900)).toBe("1 h 05 min");
  });
});

describe("the Viewers button", () => {
  it("is not there without MOD-81", async () => {
    open({ modules: ["MOD-74"] });
    await screen.findByRole("heading", { name: /Support & Feedback/ });
    expect(screen.queryByRole("button", { name: "Viewers" })).toBeNull();
  });

  it("opens who watched, and who has not yet, for a reader holding MOD-81", async () => {
    open({ modules: ["MOD-81"] });
    await userEvent.click(await screen.findByRole("button", { name: "Viewers" }));
    expect(await screen.findByText("Brice Mbarga")).toBeInTheDocument();
    expect(screen.getByText(/Opened 3 times/)).toBeInTheDocument();
    expect(screen.getByText("4 min 10 s")).toBeInTheDocument();
    expect(screen.getByText("95%")).toBeInTheDocument();
    expect(screen.queryByText("Nadege Ewane")).toBeNull();
    await userEvent.click(screen.getByRole("radio", { name: /Not Watched Yet/ }));
    expect(await screen.findByText("Nadege Ewane")).toBeInTheDocument();
  });

  it("is there for the CEO, who holds every module", async () => {
    open({ isCeo: true });
    expect(await screen.findByRole("button", { name: "Viewers" })).toBeInTheDocument();
  });
});

describe("the reader's own marks", () => {
  it("marks what they opened and what they finished", async () => {
    const card = (slug: string, title: string, seen: string | null) => ({
      slug,
      title: { fr: title, en: title },
      series: null,
      part: null,
      parts: null,
      duration: 60,
      chapters: [],
      modules: ["start"],
      poster: "/p",
      seen,
    });
    renderScreen(<VideoLibraryPage />, {
      path: "/help/videos?family=start",
      routes: {
        "/help/videos": [card("a", "Opened One", "opened"), card("b", "Done One", "finished"), card("c", "New One", null)],
      } as never,
    });
    expect(await screen.findByText("Done One")).toBeInTheDocument();
    expect(screen.getByText("Finished")).toBeInTheDocument();
    expect(screen.getByText("Watched")).toBeInTheDocument();
  });
});
