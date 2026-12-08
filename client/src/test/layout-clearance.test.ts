/**
 * On a phone the shell's <main> scrolls behind the bottom nav, and the Quick actions button floats above
 * it in the bottom-right corner. The end of every page therefore needs enough room to be scrolled clear of
 * the BUTTON, not just of the nav: <main>'s bottom padding, and the spacer that carries it past a long
 * page's overflow (app-shell.tsx), must be at least the button's distance from the bottom plus its height.
 *
 * They were 6rem, which is the nav. Filming My Workspace on 08/12/2026, Analytics' "Next" on a phone sat
 * half under the button with the scroll already at its end, and the same went for the right-hand end of
 * the last row of any long page. This pins the three numbers together, so moving the button up or making
 * it bigger has to move the clearance with it.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(join(__dirname, "..", p), "utf8");
const rem = (v: string) => (v.endsWith("rem") ? Number(v.slice(0, -3)) : Number(v) / 4);

describe("the end of a page clears the Quick actions button on a phone", () => {
  const fab = read("components/floating-actions.tsx");
  const shell = read("app/layout/app-shell.tsx");

  // `bottom-[max(6rem,var(--fab-floor,0px))]`: the floor everywhere but the chat screen, which has its own scroll.
  const bottom = rem(/fixed bottom-\[max\(([\d.]+rem),var\(--fab-floor/.exec(fab)?.[1] ?? "NaN");
  // The round trigger: `h-14 w-14`.
  const height = rem(/\bh-(\d+) w-\1 cursor-grab/.exec(fab)?.[1] ?? "NaN");

  it("reads the button's position and size", () => {
    expect(bottom).toBeGreaterThan(0);
    expect(height).toBeGreaterThan(0);
  });

  it("gives <main> enough bottom padding", () => {
    const pad = /overflow-x-hidden p-4 pb-\[([\d.]+rem)\]/.exec(shell)?.[1];
    expect(pad, "main's phone padding-bottom").toBeDefined();
    expect(rem(pad!)).toBeGreaterThanOrEqual(bottom + height);
  });

  it("gives the end-of-page spacer the same height", () => {
    const spacer = /pointer-events-none h-\[([\d.]+rem)\] md:h-6/.exec(shell)?.[1];
    const pad = /overflow-x-hidden p-4 pb-\[([\d.]+rem)\]/.exec(shell)?.[1];
    expect(spacer, "the spacer's phone height").toBeDefined();
    expect(spacer).toBe(pad);
  });
});
