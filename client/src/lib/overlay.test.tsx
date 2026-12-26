/**
 * Dismissing a notice must not close the window under it (22/12/2026): closing
 * "New version available" while adding an employee closed the form and lost
 * everything typed. Both cases press for real, through Radix's own listeners.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, it, expect, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { Dialog } from "@/components/ui/dialog";

async function press(el: Element) {
  // Radix starts listening for outside presses one tick after it opens.
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  fireEvent.pointerDown(el, { button: 0 });
  fireEvent.click(el);
}

function Screen({ onClose, mark = { "data-transient": "" } }: { onClose: () => void; mark?: Record<string, string> }) {
  return (
    <>
      <div {...mark}>
        <button type="button">Dismiss</button>
      </div>
      <button type="button">Elsewhere</button>
      <Dialog open onClose={onClose} title="New Employee">
        <input aria-label="Full name" />
      </Dialog>
    </>
  );
}

describe("an open window", () => {
  it.each([
    ["a notice", { "data-transient": "" }],
    ["an error", { "data-above-windows": "" }],
    ["a ringing call", { "data-call-surface": "ring" }],
    ["a call in progress", { "data-call-surface": "bar" }],
  ])("stays open when %s above it is pressed", async (_what, mark) => {
    const onClose = vi.fn();
    render(<Screen onClose={onClose} mark={mark} />);
    await press(screen.getByText("Dismiss"));
    expect(onClose).not.toHaveBeenCalled();
  });

  it("stays open when the button pressed goes away with the press", async () => {
    const onClose = vi.fn();
    // Gone before the click reaches the document, as React does it in the
    // browser. (In a test React waits for the end of `act`, which hides it.)
    const notice = document.createElement("div");
    notice.setAttribute("data-above-windows", "");
    const back = notice.appendChild(document.createElement("button"));
    back.textContent = "Back";
    back.addEventListener("click", () => back.remove());
    document.body.append(notice);
    render(<Dialog open onClose={onClose} title="New Employee"><input aria-label="Full name" /></Dialog>);
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    // With its button named, which `fireEvent.pointerDown` drops in jsdom: only
    // a main-button press waits for its click.
    for (const type of ["pointerdown", "click"]) back.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0 }));
    notice.remove();
    expect(screen.queryByText("Back")).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("still closes on a press outside it", async () => {
    const onClose = vi.fn();
    render(<Screen onClose={onClose} />);
    await press(screen.getByText("Elsewhere"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

/**
 * Whatever floats above windows says so. The offline notice, the error banner,
 * the install offer and a ringing call had no mark, so a press on any of them
 * closed the open form (22/12/2026).
 */
describe("what floats above windows", () => {
  /** Overlays themselves, and what stands in front of a page with no window open. */
  const NOT_NOTICES = [
    "app/layout/env-switcher.tsx", // the LIVE / TEST switch, a full screen of its own
    "components/clock-reminder.tsx", // a window
    "components/command-palette.tsx", // a window
    "features/comms/comms-live.tsx", // marked where app.tsx mounts it, with every call it shows
  ];
  const SRC = path.resolve(__dirname, "..");
  const files = (dir: string): string[] =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      // `__scaffold_check__` is the trial screen new-screen.test.ts writes and deletes while this may run.
      if (e.name.startsWith("__")) return [];
      const full = path.join(dir, e.name);
      if (e.isDirectory()) return files(full);
      return /\.tsx$/.test(e.name) && !/\.test\.tsx$/.test(e.name) ? [full] : [];
    });

  it("carries a mark lib/overlay.ts knows", () => {
    const seen: string[] = [];
    const unmarked: string[] = [];
    for (const file of files(SRC)) {
      const name = path.relative(SRC, file).split(path.sep).join("/");
      if (NOT_NOTICES.includes(name)) continue;
      const source = fs.readFileSync(file, "utf8");
      // A class list that is `fixed` at a level above a window's own (z-50).
      for (const m of source.matchAll(/"[^"\n]*\bfixed\b[^"\n]*\bz-\[(\d+)\][^"\n]*"/g)) {
        if (Number(m[1]) <= 50) continue;
        seen.push(name);
        const tag = source.slice(source.lastIndexOf("<", m.index), m.index);
        if (!/data-transient|data-above-windows|data-call-surface/.test(tag)) unmarked.push(`${name}: ${m[0].slice(0, 60)}`);
      }
    }
    expect(seen.length).toBeGreaterThan(8);
    expect(unmarked).toEqual([]);
    expect(fs.readFileSync(path.join(SRC, "app/app.tsx"), "utf8")).toMatch(/data-above-windows=""[^>]*>\s*<CommsLive \/>/);
  });
});
