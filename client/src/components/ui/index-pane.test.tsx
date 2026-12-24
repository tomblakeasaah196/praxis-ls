/**
 * IndexPane / IndexList and the locked `<SplitPane>` (FRONTEND_GUIDE §3.14).
 *
 * That nothing but the record moves needs a layout engine and is measured in
 * `e2e/record-360-scroll.spec.ts`. Here is the half jsdom can hold: what the
 * panes are given, and when the two scroll positions are touched.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { IndexList, IndexPane } from "./index-pane";
import { IndexRow } from "./index-row";
import { SplitPane } from "./split-pane";

const box = (top: number, height: number) =>
  ({ top, height, bottom: top + height, left: 0, right: 0, width: 0, x: 0, y: top, toJSON: () => "" }) as DOMRect;

afterEach(() => vi.restoreAllMocks());

describe("IndexList", () => {
  function List({ open }: { open: number }) {
    return (
      <IndexPane>
        <IndexList>
          {Array.from({ length: 40 }, (_, i) => (
            <IndexRow key={i} selected={i === open} onClick={() => undefined}>
              Client {i}
            </IndexRow>
          ))}
        </IndexList>
      </IndexPane>
    );
  }

  /** A 200px window on forty 40px rows. */
  function layOut() {
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(200);
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(1600);
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      const m = this.textContent?.match(/^Client (\d+)$/);
      if (!m) return box(0, 200);
      return box(Number(m[1]) * 40 - (this.parentElement?.scrollTop ?? 0), 40);
    });
  }

  it("brings the open row into sight when it becomes the open one, and only then", () => {
    layOut();
    const { rerender } = render(<List open={30} />);
    const list = screen.getByRole("button", { name: "Client 30" }).parentElement!;
    // Row 30 starts at 1200; centred in 200px it needs a scroll of 1120.
    expect(list.scrollTop).toBe(1120);

    // The reader scrolls off to look for another: a re-render leaves it alone.
    list.scrollTop = 0;
    rerender(<List open={30} />);
    expect(list.scrollTop).toBe(0);

    rerender(<List open={2} />);
    expect(list.scrollTop).toBe(0); // already in sight
  });

  it("holds its rows' own hidden inputs, so they cannot stretch the page", () => {
    render(<List open={0} />);
    expect(screen.getByRole("button", { name: "Client 0" }).parentElement).toHaveClass("relative");
  });
});

describe("SplitPane, locked", () => {
  function Screen({ id, ownHeight, title = 100 }: { id: string; ownHeight?: boolean; title?: number }) {
    return (
      <main style={{ overflowY: "auto", paddingTop: 24, paddingBottom: 24 }} data-title={title}>
        <SplitPane storageKey="t" label="Width" activeKind="Client" active recordKey={id} ownHeight={ownHeight}>
          {[<p key="l">List</p>, <p key="r">Record {id}</p>]}
        </SplitPane>
      </main>
    );
  }
  const root = () => document.querySelector<HTMLElement>("[data-locked]")!;
  const detail = () => document.querySelector<HTMLElement>("[data-split-detail]")!;

  function layOut(height: number) {
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(height);
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      if (this.tagName === "MAIN") return box(0, height);
      return box(Number(this.closest("main")?.getAttribute("data-title") ?? 0), 0);
    });
  }

  it("is as tall as the room left under the title", () => {
    layOut(600);
    render(<Screen id="a" />);
    expect(root()).toHaveAttribute("data-locked", "true");
    expect(root().style.height).toBe("476px"); // 600 - 100 - 24
  });

  it("takes the whole screen where the title leaves too little, so the list is never lost", () => {
    layOut(500);
    render(<Screen id="a" title={260} />);
    expect(root().style.height).toBe("452px"); // 500 - 24 - 24
  });

  it("goes back to one page where nothing fits, and where the screen has its own height", () => {
    layOut(300);
    const { unmount } = render(<Screen id="a" />);
    expect(root()).toHaveAttribute("data-locked", "false");
    unmount();
    layOut(600);
    render(<Screen id="a" ownHeight />);
    expect(root()).toHaveAttribute("data-locked", "false");
    expect(root().style.height).toBe("");
  });

  it("hands its height on to a screen that scrolls inside its own panes", () => {
    // The mail reading pane is `h-full` in here. With no height on this box a
    // long email grew past the screen and nothing scrolled (24 Dec 2026).
    layOut(600);
    const { unmount } = render(<Screen id="a" ownHeight />);
    expect(detail()).toHaveClass("h-full");
    unmount();
    render(<Screen id="a" />);
    expect(detail()).not.toHaveClass("h-full");
  });

  it("opens the next record at its top, and leaves the same one where it was", () => {
    layOut(600);
    const { rerender } = render(<Screen id="a" />);
    detail().scrollTop = 300;
    rerender(<Screen id="a" />);
    expect(detail().scrollTop).toBe(300);
    rerender(<Screen id="b" />);
    expect(detail().scrollTop).toBe(0);
  });
});
