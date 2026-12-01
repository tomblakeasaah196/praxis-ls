/**
 * useSeen: the live signature preview stayed a grey skeleton for good
 * (1 Dec 2026), because the watcher was set up once on mount, while the
 * preview's box was not on the page yet. jsdom has no IntersectionObserver, so
 * every test then took the "load at once" branch and none could see it. This
 * one installs a stand-in observer and mounts the box LATE, as the real tab does.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import * as React from "react";
import { act, render, screen } from "@testing-library/react";
import { useSeen } from "./use-seen";

type Cb = (entries: { isIntersecting: boolean }[]) => void;
const observers: { cb: Cb; els: Element[] }[] = [];

class FakeIO {
  cb: Cb;
  els: Element[] = [];
  constructor(cb: Cb) {
    this.cb = cb;
    observers.push(this);
  }
  observe(el: Element) {
    this.els.push(el);
  }
  disconnect() {
    this.els = [];
  }
  unobserve() {}
  takeRecords() {
    return [];
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
  observers.length = 0;
});

function Probe({ ready }: { ready: boolean }) {
  const [seen, ref] = useSeen();
  // The real tab first renders a loading placeholder, with no box to watch.
  if (!ready) return <p>loading</p>;
  return <div ref={ref}>{seen ? "loaded" : "waiting"}</div>;
}

describe("useSeen", () => {
  it("WATCHES A BOX THAT APPEARS AFTER THE FIRST RENDER, and loads when it comes into view", () => {
    vi.stubGlobal("IntersectionObserver", FakeIO);
    const { rerender } = render(<Probe ready={false} />);
    rerender(<Probe ready />);
    expect(screen.getByText("waiting")).toBeInTheDocument();
    const live = observers.find((o) => o.els.length > 0);
    expect(live).toBeDefined();
    act(() => live!.cb([{ isIntersecting: true }]));
    expect(screen.getByText("loaded")).toBeInTheDocument();
  });

  it("stays waiting while the box is off screen", () => {
    vi.stubGlobal("IntersectionObserver", FakeIO);
    render(<Probe ready />);
    const live = observers.find((o) => o.els.length > 0)!;
    act(() => live.cb([{ isIntersecting: false }]));
    expect(screen.getByText("waiting")).toBeInTheDocument();
  });

  it("without an observer at all, nothing is withheld", () => {
    vi.stubGlobal("IntersectionObserver", undefined);
    render(<Probe ready />);
    expect(screen.getByText("loaded")).toBeInTheDocument();
  });
});
