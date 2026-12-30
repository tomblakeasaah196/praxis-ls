/**
 * A card at the foot of the screen, the message box under it and the toasts
 * above it (`toast-floor.ts`): none of the three lies on another.
 */
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { ToastProvider, useToast } from "@/components/ui/toast";
import { useToastFloor } from "./toast-floor";

const root = document.documentElement;
const floor = () => root.style.getPropertyValue("--toast-floor");
/** What a browser would answer: where the card stands, and how high it is. */
let bottom = "16px";
let height = 64;

function Card() {
  const ref = React.useRef<HTMLDivElement>(null);
  useToastFloor(ref);
  return <div ref={ref} data-testid="card" />;
}
function Say() {
  const toast = useToast();
  return <button type="button" onClick={() => toast.info("Connection restored.")}>Say</button>;
}

beforeEach(() => {
  bottom = "16px";
  height = 64;
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(() => height);
  const real = window.getComputedStyle.bind(window);
  vi.spyOn(window, "getComputedStyle").mockImplementation((el, pseudo) =>
    (el as HTMLElement).dataset.testid === "card" ? ({ bottom } as CSSStyleDeclaration) : real(el, pseudo));
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  root.removeAttribute("style");
});

describe("the toasts and a card at the foot of the screen", () => {
  it("start above the card, and where they always did once it is gone", () => {
    const { unmount } = render(<Card />);
    expect(floor()).toBe("88px");
    unmount();
    expect(floor()).toBe("");
  });

  it("follow when the message box pushes the card up without changing its size", async () => {
    render(<Card />);
    bottom = "120px";
    await act(async () => { root.style.setProperty("--fab-floor", "120px"); });
    expect(floor()).toBe("192px");
  });

  it("a card that is not shown lifts nothing", () => {
    height = 0;
    render(<Card />);
    expect(floor()).toBe("");
  });

  it("the toasts read it", () => {
    render(<ToastProvider><Say /></ToastProvider>);
    act(() => screen.getByText("Say").click());
    expect(screen.getByText("Connection restored.").closest("[data-transient]")!.className).toContain("bottom-[var(--toast-floor,1rem)]");
  });
});
