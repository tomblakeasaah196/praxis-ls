/**
 * The one warm browser documents are printed with (services/print-browser.js):
 * two at a time, each in its own context, a deadline, one more try when the
 * browser itself died, and closed when nobody has printed for a while.
 */
"use strict";

const mockLaunched = [];
/** What each new browser does with a page; a test replaces it. */
let mockLaunch = null;

jest.mock("playwright-core", () => ({ chromium: { launch: (...a) => mockLaunch(...a) } }));
jest.mock("../../src/services/chromium", () => ({ resolveChromiumPath: () => "/usr/bin/chromium" }));

/** A browser that only counts: contexts opened and closed, and whether it is alive. */
function fakeBrowser() {
  const b = { alive: true, contexts: 0, open: 0, closed: 0, gone: null };
  b.isConnected = () => b.alive;
  b.on = (event, fn) => { if (event === "disconnected") b.gone = fn; };
  b.newContext = async () => {
    b.contexts += 1;
    b.open += 1;
    return { newPage: async () => ({ browser: b }), close: async () => { b.open -= 1; } };
  };
  b.close = async () => { if (b.alive) b.die(); b.closed += 1; };
  b.die = () => { b.alive = false; if (b.gone) b.gone(); };
  mockLaunched.push(b);
  return b;
}

/** A piece of work the test finishes by hand. */
function held() {
  const h = {};
  h.promise = new Promise((resolve, reject) => { h.done = resolve; h.fail = reject; });
  return h;
}
const tick = async () => { for (let i = 0; i < 20; i += 1) await Promise.resolve(); };

let print;
beforeEach(() => {
  mockLaunched.length = 0;
  mockLaunch = async () => fakeBrowser();
  jest.resetModules();
  print = require("../../src/services/print-browser");
});
afterEach(async () => {
  jest.useRealTimers();
  await print.closeBrowser();
});

describe("one browser, two documents at a time", () => {
  test("documents share a browser and never a context", async () => {
    const seen = await Promise.all([1, 2, 3].map((n) => print.withPage(async () => n)));
    expect(seen).toEqual([1, 2, 3]);
    expect(mockLaunched).toHaveLength(1);
    expect(mockLaunched[0].contexts).toBe(3);
    expect(mockLaunched[0].open).toBe(0);
  });

  test("the third waits for a place, and takes the first one free", async () => {
    const [a, b] = [held(), held()];
    const started = [];
    const one = print.withPage(() => { started.push("a"); return a.promise; });
    const two = print.withPage(() => { started.push("b"); return b.promise; });
    const three = print.withPage(async () => { started.push("c"); return "c"; });
    await tick();
    expect(started).toEqual(["a", "b"]);
    b.done("b");
    await expect(two).resolves.toBe("b");
    await expect(three).resolves.toBe("c");
    a.done("a");
    await expect(one).resolves.toBe("a");
  });

  test("a reader who leaves gives up the place and is not printed for", async () => {
    const [a, b] = [held(), held()];
    const busy = [print.withPage(() => a.promise), print.withPage(() => b.promise)];
    const left = new AbortController();
    const work = jest.fn();
    const waiting = print.withPage(work, { signal: left.signal });
    left.abort();
    await expect(waiting).rejects.toMatchObject({ name: "AbortError" });
    a.done(); b.done();
    await Promise.all(busy);
    expect(work).not.toHaveBeenCalled();
    // Nothing was left behind: the next two still run at once.
    await expect(print.withPage(async () => "next")).resolves.toBe("next");
  });
});

describe("when something goes wrong", () => {
  test("a document whose browser died is printed once more, on a new one", async () => {
    let tries = 0;
    const out = await print.withPage(async (page) => {
      tries += 1;
      if (tries === 1) { page.browser.die(); throw new Error("Target page, context or browser has been closed"); }
      return "printed";
    });
    expect(out).toBe("printed");
    expect(mockLaunched).toHaveLength(2);
  });

  test("twice is not the browser's fault: the error is told", async () => {
    const work = jest.fn(async (page) => { page.browser.die(); throw new Error("closed again"); });
    await expect(print.withPage(work)).rejects.toThrow("closed again");
    expect(work).toHaveBeenCalledTimes(2);
  });

  test("an error in the document itself is told at once, on a browser that stays", async () => {
    const work = jest.fn(async () => { throw new Error("bad html"); });
    await expect(print.withPage(work)).rejects.toThrow("bad html");
    expect(work).toHaveBeenCalledTimes(1);
    await print.withPage(async () => null);
    expect(mockLaunched).toHaveLength(1);
  });

  test("a page that hangs is stopped, says so, and gives its place back", async () => {
    await expect(print.withPage(() => new Promise(() => {}), { deadlineMs: 20 })).rejects.toMatchObject({ code: "PDF_TIMEOUT", status: 503 });
    expect(mockLaunched[0].alive).toBe(false);
    await expect(print.withPage(async () => "after")).resolves.toBe("after");
    expect(mockLaunched).toHaveLength(2);
  });

  test("a browser that will not start is an error, and the next print tries again", async () => {
    mockLaunch = async () => { throw new Error("no browser here"); };
    await expect(print.withPage(async () => null)).rejects.toThrow("no browser here");
    mockLaunch = async () => fakeBrowser();
    await expect(print.withPage(async () => "ok")).resolves.toBe("ok");
  });
});

describe("the memory goes back", () => {
  test("after a minute unused it closes, and the next document starts another", async () => {
    jest.useFakeTimers();
    await print.withPage(async () => null);
    jest.advanceTimersByTime(print.IDLE_MS - 1);
    expect(mockLaunched[0].alive).toBe(true);
    jest.advanceTimersByTime(1);
    await tick();
    expect(mockLaunched[0].alive).toBe(false);
    await print.withPage(async () => null);
    expect(mockLaunched).toHaveLength(2);
  });

  test("it is renewed after enough documents, however busy the day", async () => {
    for (let i = 0; i < print.RENEW_AFTER; i += 1) await print.withPage(async () => null);
    await print.withPage(async () => null);
    expect(mockLaunched).toHaveLength(2);
    expect(mockLaunched[0].alive).toBe(false);
  });
});
