/**
 * B-05 (meeting 03/12/2026): "Idle must really be idle." What counts as the
 * person working, shared across every tab, and why a late event cannot undo a
 * lock that is already due.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { activity, startActivityTracking } from "./activity";

let stop: (() => void) | null = null;
beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  activity.setGuard(null);
  activity.reset();
  stop = startActivityTracking();
});
afterEach(() => {
  stop?.();
  activity.setGuard(null);
  vi.useRealTimers();
});

describe("activity", () => {
  it.each(["keydown", "pointerdown", "pointermove", "wheel", "touchstart", "input", "dragover", "drop"])(
    "a %s counts",
    (name) => {
      vi.advanceTimersByTime(30 * 60_000);
      expect(activity.idleMs()).toBeGreaterThanOrEqual(30 * 60_000);
      window.dispatchEvent(new Event(name));
      expect(activity.idleMs()).toBe(0);
    },
  );

  it("a scroll anywhere on the page counts, though scroll does not bubble", () => {
    const box = document.createElement("div");
    document.body.appendChild(box);
    vi.advanceTimersByTime(10 * 60_000);
    box.dispatchEvent(new Event("scroll", { bubbles: false }));
    expect(activity.idleMs()).toBe(0);
    box.remove();
  });

  it("is shared: activity in another tab is this tab's activity too", () => {
    vi.advanceTimersByTime(45 * 60_000);
    localStorage.setItem(activity.KEY, String(Date.now() - 1_000));
    expect(activity.idleMs()).toBeLessThanOrEqual(1_000);
  });

  it("writes this tab's activity where the other tabs read it", () => {
    vi.advanceTimersByTime(20 * 60_000);
    window.dispatchEvent(new Event("keydown"));
    expect(Number(localStorage.getItem(activity.KEY))).toBe(Date.now());
  });

  it("holds the person as busy while something they started runs (an upload, a call)", () => {
    const release = activity.hold();
    vi.advanceTimersByTime(3 * 60 * 60_000);
    expect(activity.idleMs()).toBe(0);
    expect(activity.busy()).toBe(true);
    release();
    release(); // twice is harmless
    expect(activity.busy()).toBe(false);
    vi.advanceTimersByTime(60_000);
    expect(activity.idleMs()).toBe(60_000);
  });

  it("holds while a video plays, and lets go when it stops", () => {
    const video = document.createElement("video");
    document.body.appendChild(video);
    video.dispatchEvent(new Event("playing"));
    vi.advanceTimersByTime(2 * 60 * 60_000);
    expect(activity.idleMs()).toBe(0);
    video.dispatchEvent(new Event("pause"));
    expect(activity.busy()).toBe(false);
    video.remove();
  });

  it("asks the lock first: an event after the limit does not count", () => {
    let locked = false;
    activity.setGuard(() => {
      if (activity.idleMs() >= 60 * 60_000) {
        locked = true;
        return true;
      }
      return false;
    });
    vi.advanceTimersByTime(2 * 60 * 60_000);
    window.dispatchEvent(new Event("pointermove"));
    expect(locked).toBe(true);
    expect(activity.idleMs()).toBeGreaterThanOrEqual(2 * 60 * 60_000);
  });

  it("reports whole seconds for the server", () => {
    vi.advanceTimersByTime(90_500);
    expect(activity.idleSeconds()).toBe(90);
  });
});
