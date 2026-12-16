/**
 * The help video player and library (doc/HELP_CENTER.md §7.4). What is worth
 * guarding: a link opens at its moment, a click on a line seeks to it, the line
 * being spoken is the lit one, a moment can be copied as a link, a hidden video
 * reads as unavailable rather than an error, and the library shows only what
 * the server sent.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { apiClientMock, apiError, authContextMock, renderScreen } from "@/test/screen-harness";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { VideoPlayerPage } from "./video-player";
import { VideoLibrary, VideoLibraryPage } from "./video-library";
import {
  CAPTIONS_KEY,
  applyCaptions,
  cueIndexAt,
  momentFromQuery,
  momentLink,
  saveCaptions,
  savedCaptions,
  seriesLine,
  shownCaptions,
} from "./video-api";

const VIDEO = {
  slug: "p1-first-steps",
  title: { fr: "Premiers pas", en: "First Steps" },
  series: "Introduction",
  part: 1,
  parts: 2,
  voice: "fr",
  duration: 60,
  chapters: [
    { n: 1, title: { fr: "Bienvenue", en: "Welcome" }, start: 0, end: 20 },
    { n: 2, title: { fr: "Trouver de l'aide", en: "Getting Help" }, start: 20, end: 60 },
  ],
  cues: [
    { start: 0, end: 8, chapter: 1, route: null, fr: "Bienvenue.", en: "Welcome." },
    { start: 20, end: 30, chapter: 2, route: "/help", fr: "Ouvrez l'aide.", en: "Open Help." },
    { start: 40, end: 50, chapter: 2, route: null, fr: "Voilà.", en: "There it is." },
  ],
  media: {
    video: "/api/help-media/p1-first-steps/video?ticket=t",
    captions: { en: "/api/help-media/p1-first-steps/captions-en?ticket=t", fr: "/api/help-media/p1-first-steps/captions-fr?ticket=t" },
    poster: "/api/help-media/p1-first-steps/poster?ticket=t",
    expires_in: 21600,
  },
};

const open = (path = "/help/videos/p1-first-steps", routes: Record<string, unknown> = { "/help/videos/p1-first-steps": VIDEO }) =>
  renderScreen(<VideoPlayerPage />, { path, pattern: "/help/videos/:slug", routes: routes as never });

beforeEach(() => {
  // jsdom has no media playback; the player only needs play() to exist.
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
});
afterEach(() => vi.restoreAllMocks());

describe("the player's arithmetic", () => {
  it("reads ?t= as seconds or as a clock, and never past the end", () => {
    expect(momentFromQuery("134", 600)).toBe(134);
    expect(momentFromQuery("02:14", 600)).toBe(134);
    expect(momentFromQuery("nonsense", 600)).toBe(0);
    expect(momentFromQuery(null, 600)).toBe(0);
    expect(momentFromQuery("9999", 60)).toBe(59.5);
  });

  it("keeps the last line lit through the pause after it", () => {
    expect(cueIndexAt(VIDEO.cues, 0)).toBe(0);
    expect(cueIndexAt(VIDEO.cues, 12)).toBe(0);
    expect(cueIndexAt(VIDEO.cues, 25)).toBe(1);
    expect(cueIndexAt(VIDEO.cues, 59)).toBe(2);
  });

  it("writes a moment as whole seconds, and names the part in each language", () => {
    expect(momentLink("https://x.test", "p1-first-steps", 134.8)).toBe("https://x.test/help/videos/p1-first-steps?t=134");
    expect(seriesLine(VIDEO, "en")).toBe("Introduction, Part 1 of 2");
    expect(seriesLine(VIDEO, "fr")).toBe("Introduction, partie 1 sur 2");
  });
});

describe("the player's captions", () => {
  const tracks = () => [
    { kind: "subtitles", language: "en", mode: "disabled" },
    { kind: "subtitles", language: "fr", mode: "disabled" },
  ];
  afterEach(() => window.localStorage.removeItem(CAPTIONS_KEY));

  it("start off for a reader who never turned them on", () => {
    expect(savedCaptions()).toBe("off");
    const list = tracks();
    applyCaptions(list, savedCaptions());
    expect(list.map((t) => t.mode)).toEqual(["disabled", "disabled"]);
  });

  it("remember the language a reader turned on, and that they turned them off again", () => {
    const list = tracks();
    list[1].mode = "showing"; // the reader picks Français in the video's menu
    saveCaptions(shownCaptions(list));
    expect(savedCaptions()).toBe("fr");
    const next = tracks();
    applyCaptions(next, savedCaptions());
    expect(next.map((t) => t.mode)).toEqual(["disabled", "showing"]);

    next[1].mode = "disabled";
    saveCaptions(shownCaptions(next));
    expect(savedCaptions()).toBe("off");
  });

  it("treat a stored value they do not know as off", () => {
    window.localStorage.setItem(CAPTIONS_KEY, "de");
    expect(savedCaptions()).toBe("off");
  });
});

describe("the player", () => {
  it("shows the video with both caption tracks and its transcript", async () => {
    const { container } = open();
    expect(await screen.findByRole("heading", { name: "First Steps", level: 1 })).toBeInTheDocument();
    const video = container.querySelector("video")!;
    expect(video.getAttribute("src")).toBe(VIDEO.media.video);
    expect(video.getAttribute("poster")).toBe(VIDEO.media.poster);
    const tracks = [...container.querySelectorAll("track")].map((t) => [t.getAttribute("srclang"), t.getAttribute("src")]);
    expect(tracks).toEqual([["en", VIDEO.media.captions.en], ["fr", VIDEO.media.captions.fr]]);
    // Captions start off (support ticket, 8 Dec 2026): no track is the default one.
    expect([...container.querySelectorAll("track")].some((t) => t.hasAttribute("default"))).toBe(false);
    expect(screen.getByRole("button", { name: /Open Help\./ })).toBeInTheDocument();
  });

  it("opens at ?t= once the file's length is known, and lights that line", async () => {
    const { container } = open("/help/videos/p1-first-steps?t=25");
    await screen.findByRole("heading", { name: "First Steps", level: 1 });
    const video = container.querySelector("video")!;
    fireEvent.loadedMetadata(video);
    expect(video.currentTime).toBe(25);
    expect(screen.getByRole("button", { name: /Open Help\./ })).toHaveAttribute("aria-current", "true");
    // The lit line's screen is offered; the reader can open /help.
    expect(screen.getByRole("link", { name: "Open This Screen" })).toHaveAttribute("href", "/help");
  });

  it("seeks to a line and to a chapter on click", async () => {
    const { container } = open();
    await screen.findByRole("heading", { name: "First Steps", level: 1 });
    const video = container.querySelector("video")!;
    await userEvent.click(screen.getByRole("button", { name: /There it is\./ }));
    expect(video.currentTime).toBe(40);
    expect(screen.getByRole("button", { name: /There it is\./ })).toHaveAttribute("aria-current", "true");
    await userEvent.click(screen.getByRole("button", { name: /Getting Help/ }));
    expect(video.currentTime).toBe(20);
  });

  it("copies a link to the moment on screen", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    const { container } = open();
    await screen.findByRole("heading", { name: "First Steps", level: 1 });
    container.querySelector("video")!.currentTime = 42.6;
    await userEvent.click(screen.getByRole("button", { name: "Copy Link at This Moment" }));
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/help/videos/p1-first-steps?t=42`);
    expect(await screen.findByText("Link copied")).toBeInTheDocument();
  });

  it("says a video the reader may not see is not available, not that something broke", async () => {
    open("/help/videos/finance-intro", { "/help/videos/finance-intro": apiError(404, "There is no such video.", "HELP_VIDEO_NOT_FOUND") });
    expect(await screen.findByText("This video is not available")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

describe("the library", () => {
  it("shows a folder's videos as cards opening the player", async () => {
    renderScreen(<VideoLibraryPage />, {
      path: "/help/videos?family=start",
      routes: {
        "/help/videos": [
          { slug: "p1-first-steps", title: VIDEO.title, series: "Introduction", part: 1, parts: 2, duration: 134, chapters: VIDEO.chapters, modules: ["start"], poster: VIDEO.media.poster },
        ],
      },
    });
    const card = await screen.findByRole("link", { name: /First Steps/ });
    expect(card).toHaveAttribute("href", "/help/videos/p1-first-steps");
    expect(card).toHaveTextContent("02:14");
    expect(card).toHaveTextContent("2 Chapters");
  });

  it("says so when there is nothing to watch", async () => {
    renderScreen(<VideoLibraryPage />, { routes: { "/help/videos": [] } });
    await waitFor(() => expect(screen.getByText("No videos for you yet")).toBeInTheDocument());
  });

  it("inside /help draws its heading only when there is something to watch", async () => {
    const heading = <h2 id="help-videos">Videos Heading</h2>;
    const { unmount } = renderScreen(<VideoLibrary empty="nothing" heading={heading} headingId="help-videos" />, {
      routes: { "/help/videos": [] },
    });
    await waitFor(() => expect(screen.queryByText("Loading videos")).not.toBeInTheDocument());
    expect(screen.queryByText("Videos Heading")).not.toBeInTheDocument();
    expect(screen.queryByText("No videos for you yet")).not.toBeInTheDocument();
    unmount();

    renderScreen(<VideoLibrary empty="nothing" heading={heading} headingId="help-videos" />, {
      routes: {
        "/help/videos": [
          { slug: "p1-first-steps", title: VIDEO.title, series: "Introduction", part: 1, parts: 2, duration: 134, chapters: VIDEO.chapters, modules: ["start"], poster: VIDEO.media.poster },
        ],
      },
    });
    expect(await screen.findByRole("region", { name: "Videos Heading" })).toBeInTheDocument();
    // It opens on the folders (doc/HELP_CENTER.md §7.5): Getting Started holds the introduction.
    expect(screen.getByRole("link", { name: /Getting Started/ })).toHaveAttribute("href", "/help/videos?family=start");
  });
});
