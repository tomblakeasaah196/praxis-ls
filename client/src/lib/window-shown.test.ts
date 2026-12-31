/** While a window is shown in a call, no tab of this browser lets a message pop up. */
import { beforeEach, describe, expect, it, vi } from "vitest";

/** The browser's locks and its line between tabs, for as many tabs as a test has. */
function browser() {
  const held: { name: string; mode: string; done: () => void }[] = [];
  const waiting: { name: string; mode: string; run: () => void }[] = [];
  const free = (r: { name: string; mode: string }) => !held.some((h) => h.name === r.name && (h.mode === "exclusive" || r.mode === "exclusive"));
  const next = () => { for (const w of [...waiting]) if (free(w)) { waiting.splice(waiting.indexOf(w), 1); w.run(); } };
  const lines: { onmessage: (() => void) | null }[] = [];
  return {
    crash: () => { held.splice(0); next(); },
    locks: {
      request: (name: string, ...rest: unknown[]) => new Promise<void>((resolve) => {
        const fn = rest.at(-1) as () => unknown;
        const mode = (rest.length > 1 ? (rest[0] as { mode: string }).mode : "exclusive");
        waiting.push({ name, mode, run: () => {
          const h = { name, mode, done: () => {} };
          held.push(h);
          void Promise.resolve(fn()).then(() => { if (held.includes(h)) held.splice(held.indexOf(h), 1); resolve(); next(); });
        } });
        next();
      }),
      query: async () => ({ held: held.map(({ name }) => ({ name })) }),
    },
    Channel: class { onmessage: (() => void) | null = null; constructor() { lines.push(this); } postMessage() { for (const l of lines) if (l !== this) l.onmessage?.(); } },
  };
}
const settle = async () => { for (let i = 0; i < 6; i += 1) await Promise.resolve(); };
type Tab = typeof import("./window-shown");
let world: ReturnType<typeof browser>;
const tab = async (): Promise<Tab> => { vi.resetModules(); const t = await import("./window-shown"); t.listenForShownWindows(); await settle(); return t; };

beforeEach(() => {
  world = browser();
  Object.defineProperty(navigator, "locks", { configurable: true, value: world.locks });
  vi.stubGlobal("BroadcastChannel", world.Channel);
});

describe("a window is shown", () => {
  it("every tab knows, for as long as it lasts", async () => {
    const [one, two] = [await tab(), await tab()];
    expect([one.aWindowIsShown(), two.aWindowIsShown()]).toEqual([false, false]);
    const end = one.showingAWindow();
    await settle();
    expect([one.aWindowIsShown(), two.aWindowIsShown()]).toEqual([true, true]);
    end();
    await settle();
    expect([one.aWindowIsShown(), two.aWindowIsShown()]).toEqual([false, false]);
  });

  it("a tab opened later knows too", async () => {
    (await tab()).showingAWindow();
    await settle();
    expect((await tab()).aWindowIsShown()).toBe(true);
  });

  it("the tab that shows it crashes: no other stays silent", async () => {
    const [one, two] = [await tab(), await tab()];
    one.showingAWindow();
    await settle();
    world.crash();
    await settle();
    expect(two.aWindowIsShown()).toBe(false);
  });

  it("again after the first has ended", async () => {
    const one = await tab();
    one.showingAWindow()();
    await settle();
    one.showingAWindow();
    await settle();
    expect(one.aWindowIsShown()).toBe(true);
  });
});
