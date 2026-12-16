/**
 * APP-01: a release announced over the live connection starts the update check
 * at once, but only when it names a build other than the one running; and the
 * background fetch of the rest of the build is asked for politely.
 */
import { describe, it, expect, vi } from "vitest";
import { askToWarm, onBuildAnnounced, runningBuild } from "./build-watch";

describe("runningBuild", () => {
  it("reads the entry script this page started from", () => {
    const doc = document.implementation.createHTMLDocument("x");
    doc.head.innerHTML =
      '<script type="module" crossorigin src="/assets/index-AbC123.js"></script>' +
      '<script src="/push-handler.js"></script>';
    expect(runningBuild(doc)).toBe("/assets/index-AbC123.js");
  });

  it("is null in development, where there is no built entry", () => {
    const doc = document.implementation.createHTMLDocument("x");
    doc.head.innerHTML = '<script type="module" src="/src/main.tsx"></script>';
    expect(runningBuild(doc)).toBeNull();
  });
});

describe("onBuildAnnounced", () => {
  it("checks for the update at once when the server serves another build", () => {
    const check = vi.fn(async () => {});
    expect(onBuildAnnounced({ build: "/assets/index-NEW.js" }, "/assets/index-OLD.js", check)).toBe(true);
    expect(check).toHaveBeenCalledWith({ force: true });
  });

  it("does nothing when the page is already on that build", () => {
    const check = vi.fn(async () => {});
    expect(onBuildAnnounced({ build: "/assets/index-OLD.js" }, "/assets/index-OLD.js", check)).toBe(false);
    expect(check).not.toHaveBeenCalled();
  });

  it("does nothing when either side has no built client", () => {
    const check = vi.fn(async () => {});
    expect(onBuildAnnounced({ build: null }, "/assets/index-OLD.js", check)).toBe(false);
    expect(onBuildAnnounced({ build: "/assets/index-NEW.js" }, null, check)).toBe(false);
    expect(check).not.toHaveBeenCalled();
  });
});

describe("askToWarm", () => {
  const nav = (controller: unknown, saveData = false) =>
    ({ serviceWorker: { controller }, connection: { saveData } }) as unknown as Navigator;

  it("asks the controlling service worker to fetch the rest of the build", () => {
    const postMessage = vi.fn();
    expect(askToWarm(nav({ postMessage }))).toBe(true);
    expect(postMessage).toHaveBeenCalledWith({ type: "PRAXIS_WARM" });
  });

  it("names the build this page runs, so the device keeps its screens after later deploys", () => {
    const postMessage = vi.fn();
    expect(askToWarm(nav({ postMessage }), "/assets/index-AbC123.js")).toBe(true);
    expect(postMessage).toHaveBeenCalledWith({ type: "PRAXIS_WARM", build: "/assets/index-AbC123.js" });
  });

  it("does not ask when the person has turned on data saving, or nothing controls the page", () => {
    const postMessage = vi.fn();
    expect(askToWarm(nav({ postMessage }, true))).toBe(false);
    expect(askToWarm(nav(null))).toBe(false);
    expect(postMessage).not.toHaveBeenCalled();
  });
});
