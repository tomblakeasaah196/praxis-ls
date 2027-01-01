/**
 * Where a pop-up stands while a window is open (APP-57). jsdom lays nothing
 * out, so the boxes here say how large they are; `e2e/popup-clear.spec.ts`
 * presses the real buttons.
 */
import * as React from "react";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import { usePopupPlace } from "./popup-place";

type Box = [left: number, top: number, right: number, bottom: number];
const rect = ([left, top, right, bottom]: Box) => ({ left, top, right, bottom, width: right - left, height: bottom - top, x: left, y: top, toJSON: () => null }) as DOMRect;
const box = (b: Box) => ({ "data-box": b.join() });

beforeEach(() => {
  vi.stubGlobal("innerWidth", 390);
  vi.stubGlobal("innerHeight", 800);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return rect((this.dataset.box ?? "0,0,0,0").split(",").map(Number) as Box);
  });
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
    return this.getBoundingClientRect().height;
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** A message 60 tall at the foot of the screen, over whatever is there. */
function Message({ at = [16, 724, 374, 784], id = "message" }: { at?: Box; id?: string }) {
  return (
    <div ref={usePopupPlace()} data-testid={id} {...box(at)} style={{ position: "fixed", zIndex: 60 }}>
      <p {...box(at)}>Saved</p>
    </div>
  );
}
function Window({ at, foot, z = 50, children }: { at: Box; foot?: Box; z?: number; children?: React.ReactNode }) {
  return (
    <div role="dialog" data-testid="window" {...box(at)} style={{ zIndex: z }}>
      <div {...box([at[0], at[1], at[2], foot ? foot[1] : at[3]])}>{children}</div>
      {foot && <footer data-testid="foot" {...box(foot)}>Save</footer>}
    </div>
  );
}
const FULL: Box = [0, 50, 390, 800];
const FOOT: Box = [0, 730, 390, 800];

describe("a pop-up and an open window", () => {
  it("stays at its own edge with no window, or beside one it does not reach", () => {
    const { getByTestId, rerender } = render(<Message />);
    expect(getByTestId("message").style.bottom).toBe("");
    rerender(<><Window at={[0, 50, 390, 600]} /><Message /></>);
    expect(getByTestId("message").style.bottom).toBe("");
    expect(getByTestId("window").style.paddingBottom).toBe("");
  });

  it("stands over the row of the buttons of a full window, which makes the room, and gives it back", () => {
    const { getByTestId, rerender } = render(<><Window at={FULL} foot={FOOT} /><Message /></>);
    // 60 tall, 8 on each side of it.
    expect(getByTestId("foot").style.marginTop).toBe("76px");
    expect(getByTestId("message").style.bottom).toBe(`${800 - (730 - 8)}px`);
    rerender(<Window at={FULL} foot={FOOT} />);
    expect(getByTestId("foot").style.marginTop).toBe("");
  });

  it("stands at the foot of a full window that has no such row", () => {
    const { getByTestId } = render(<><Window at={FULL} /><Message /></>);
    expect(getByTestId("window").style.paddingBottom).toBe("76px");
    expect(getByTestId("message").style.bottom).toBe("8px");
  });

  it("several stand one above the other, and the window makes room for all", () => {
    const { getByTestId } = render(<><Window at={FULL} foot={FOOT} /><Message /><Message id="second" at={[16, 700, 374, 740]} /></>);
    expect(getByTestId("foot").style.marginTop).toBe(`${68 + 48 + 8}px`);
    expect(getByTestId("message").style.bottom).toBe("78px");
    expect(getByTestId("second").style.bottom).toBe(`${78 + 68}px`);
  });

  it("stands above a small window at the foot of a phone, which is left as it is", () => {
    const { getByTestId } = render(<><Window at={[0, 400, 390, 800]} foot={FOOT} /><Message /></>);
    expect(getByTestId("message").style.bottom).toBe("408px");
    expect(getByTestId("foot").style.marginTop).toBe("");
  });

  it("stands beside a panel at the right of a computer", () => {
    vi.stubGlobal("innerWidth", 1280);
    const { getByTestId } = render(<><Window at={[880, 50, 1280, 800]} foot={[880, 730, 1280, 800]} /><Message at={[880, 724, 1264, 784]} /></>);
    expect(getByTestId("message").style.left).toBe(`${880 - 16 - 384}px`);
    expect(getByTestId("message").style.bottom).toBe("16px");
    expect(getByTestId("foot").style.marginTop).toBe("");
  });

  it("is over the window in front, not the one under it, nor one it lies under, nor one that is closing", () => {
    const back: Box = [0, 50, 390, 799];
    const { getAllByTestId } = render(<><Window at={back} /><Window at={FULL} /><Message /></>);
    expect(getAllByTestId("window").map((w) => w.style.paddingBottom)).toEqual(["", "76px"]);
    cleanup();
    const over = render(<><Window at={FULL} z={80} /><Message /></>);
    expect(over.getByTestId("window").style.paddingBottom).toBe("");
  });

  it("is not moved into a window that the screen of a call covers", () => {
    const { getByTestId } = render(<><Window at={FULL} foot={FOOT} /><section data-call-surface="screen" {...box([0, 0, 390, 800])} /><Message /></>);
    expect(getByTestId("message").style.bottom).toBe("");
    expect(getByTestId("foot").style.marginTop).toBe("");
  });

  it("moves when a window opens after it", async () => {
    const { getByTestId } = render(<Message />);
    const late = document.createElement("div");
    late.setAttribute("role", "dialog");
    late.style.zIndex = "50";
    late.dataset.box = FULL.join();
    late.innerHTML = `<div data-box="${FULL.join()}"></div>`;
    await act(async () => {
      document.body.append(late);
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(late.style.paddingBottom).toBe("76px");
    await act(async () => {
      late.remove();
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(getByTestId("message").style.bottom).toBe("");
  });
});

describe("whatever pops up over windows", () => {
  const SRC = path.resolve(__dirname, "..");
  const files = (dir: string): string[] =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      // `__scaffold_check__` is the trial screen new-screen.test.ts writes and deletes while this may run.
      if (e.name.startsWith("__")) return [];
      const full = path.join(dir, e.name);
      if (e.isDirectory()) return files(full);
      return /\.tsx$/.test(e.name) && !/\.test\.tsx$/.test(e.name) ? [full] : [];
    });

  it("has its place from usePopupPlace", () => {
    const seen: string[] = [];
    const without: string[] = [];
    for (const file of files(SRC)) {
      const source = fs.readFileSync(file, "utf8");
      // A fixed box above the level of a window (z-50), with the mark of a pop-up (lib/overlay.test.tsx).
      for (const m of source.matchAll(/"[^"\n]*\bfixed\b[^"\n]*\bz-\[(\d+)\][^"\n]*"/g)) {
        const tag = source.slice(source.lastIndexOf("<", m.index), m.index);
        if (Number(m[1]) <= 50 || !/data-transient|data-above-windows/.test(tag)) continue;
        const name = path.relative(SRC, file).split(path.sep).join("/");
        seen.push(name);
        if (!/ref=\{place\}/.test(tag) || !/const place = usePopupPlace\(\)/.test(source)) without.push(name);
      }
    }
    expect(seen.length).toBeGreaterThan(5);
    expect(without).toEqual([]);
  });
});
