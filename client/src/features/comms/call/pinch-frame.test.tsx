/** A table read on a phone: two fingers, a double tap, and never off the edge. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { around, MOST, within } from "./pinch";
import { PinchFrame } from "./pinch-frame";

const BOX = { width: 300, height: 200 };

describe("where the picture stands in its frame", () => {
  it("is never smaller than the frame, never larger than five times, and never off its edge", () => {
    expect(within({ k: 0.4, x: 50, y: -50 }, BOX)).toEqual({ k: 1, x: 0, y: 0 });
    expect(within({ k: 9, x: 0, y: 0 }, BOX).k).toBe(MOST);
    expect(within({ k: 2, x: 40, y: 40 }, BOX)).toEqual({ k: 2, x: 0, y: 0 });
    expect(within({ k: 2, x: -900, y: -900 }, BOX)).toEqual({ k: 2, x: -300, y: -200 });
  });

  it("grows around the place under the fingers", () => {
    const next = around({ k: 1, x: 0, y: 0 }, { x: 100, y: 50 }, 2);
    expect(next).toEqual({ k: 2, x: -100, y: -50 });
    // The same point of the picture is still at 100, 50.
    expect([next.x + 2 * 100, next.y + 2 * 50]).toEqual([100, 50]);
  });
});

describe("the fingers", () => {
  // jsdom has no PointerEvent: a mouse event with a finger's number does.
  const finger = (el: Element, type: string, id: number, x: number, y: number, at = 0) => {
    const e = new MouseEvent(type, { bubbles: true, clientX: x, clientY: y });
    Object.defineProperties(e, { pointerId: { value: id }, timeStamp: { value: at } });
    fireEvent(el, e);
  };
  const draw = () => {
    render(<PinchFrame><p>A table</p><button type="button">Show Anyway</button></PinchFrame>);
    const frame = document.querySelector<HTMLElement>("[data-pinch]")!;
    return { frame, moved: () => (frame.firstElementChild as HTMLElement).style.transform };
  };
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, ...BOX } as DOMRect);
  });

  it("two of them enlarge it, one moves it, and a double tap brings the whole back", () => {
    const { frame, moved } = draw();
    expect(frame.style.touchAction).toBe("pan-y");
    finger(frame, "pointerdown", 1, 100, 100);
    finger(frame, "pointerdown", 2, 200, 100);
    finger(frame, "pointermove", 2, 300, 100);
    expect(frame.dataset.enlarged).toBe("true");
    expect(moved()).toContain("scale(2)");
    // One finger on it moves the picture now, and not the page.
    expect(frame.style.touchAction).toBe("none");
    finger(frame, "pointerup", 2, 300, 100);
    const before = moved();
    finger(frame, "pointermove", 1, 60, 100);
    expect(moved()).not.toBe(before);
    finger(frame, "pointerup", 1, 60, 100);
    for (const at of [1_000, 1_150]) {
      finger(frame, "pointerdown", 3, 50, 50, at);
      finger(frame, "pointerup", 3, 50, 50, at);
    }
    expect(moved()).toBe("");
  });

  it("a double tap enlarges the place that was tapped; two slow ones do nothing", () => {
    const { frame, moved } = draw();
    const tap = (at: number) => { finger(frame, "pointerdown", 1, 100, 100, at); finger(frame, "pointerup", 1, 100, 100, at); };
    tap(1_000);
    tap(1_600);
    expect(moved()).toBe("");
    tap(1_700);
    expect(moved()).toContain("scale(2.5)");
  });

  it("one finger on the whole picture is the page's own scroll", () => {
    const { frame, moved } = draw();
    finger(frame, "pointerdown", 1, 100, 100);
    finger(frame, "pointermove", 1, 100, 20);
    expect(moved()).toBe("");
  });

  it("one press is told once no second one follows; a drag, two presses and an enlarged picture tell nothing", () => {
    vi.useFakeTimers();
    const press = vi.fn();
    render(<PinchFrame onPress={press}><p>A table</p></PinchFrame>);
    const frame = document.querySelector<HTMLElement>("[data-pinch]")!;
    const tap = (at: number, to = 100) => { finger(frame, "pointerdown", 1, 100, 100, at); finger(frame, "pointermove", 1, to, 100, at); finger(frame, "pointerup", 1, to, 100, at); };
    const later = () => vi.advanceTimersByTime(400);
    tap(1_000, 180);
    later();
    expect(press).not.toHaveBeenCalled();
    tap(2_000);
    expect(press).not.toHaveBeenCalled();
    later();
    expect(press).toHaveBeenCalledTimes(1);
    tap(3_000);
    tap(3_150);
    later();
    expect(frame.dataset.enlarged).toBe("true");
    tap(4_000);
    later();
    expect(press).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it("a button on it is pressed, twice if need be, and enlarges nothing", () => {
    const { moved } = draw();
    const key = screen.getByRole("button", { name: "Show Anyway" });
    for (const at of [1_000, 1_100]) { finger(key, "pointerdown", 1, 20, 20, at); finger(key, "pointerup", 1, 20, 20, at); }
    expect(moved()).toBe("");
  });

  it("a trackpad's pinch enlarges the picture and not the page; its scroll is left alone", () => {
    const { frame, moved } = draw();
    const wheel = (ctrlKey: boolean) => {
      const e = new WheelEvent("wheel", { deltaY: -100, ctrlKey, clientX: 10, clientY: 10, cancelable: true, bubbles: true });
      fireEvent(frame, e);
      return e.defaultPrevented;
    };
    expect(wheel(false)).toBe(false);
    expect(moved()).toBe("");
    expect(wheel(true)).toBe(true);
    expect(moved()).toContain("scale(2.7");
  });
});
