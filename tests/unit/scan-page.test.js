"use strict";
/**
 * How many times a page of a scan is read (src/services/scan-page.js). A second
 * reading costs as much as the first: it is for words that are missing, and for a
 * page read badly, never for a few doubtful words. Here the drawing thread and the
 * reading program answer what each case needs; the judging is the real one.
 */
const { EventEmitter } = require("events");
const { PassThrough } = require("stream");

const COLS = 20;
const LINES = 3;
/** Sixty words as black bars: twenty a line. */
const bars = Array.from({ length: COLS * LINES }, (_, i) => ({ x: 40 + (i % COLS) * 95, y: 60 + Math.floor(i / COLS) * 90, w: 70, h: 30, line: Math.floor(i / COLS) }));
const WIDTH = 2000;
const HEIGHT = 400;
const mockPage = () => {
  const pixels = Buffer.alloc(WIDTH * HEIGHT, 255);
  for (const b of bars) for (let y = b.y; y < b.y + b.h; y += 1) pixels.fill(0, y * WIDTH + b.x, y * WIDTH + b.x + b.w);
  return { width: WIDTH, height: HEIGHT, dpi: 300, grey: pixels, light: pixels };
};
const mockAsked = [];
let mockSays = [];

jest.mock("worker_threads", () => ({
  Worker: class extends require("events").EventEmitter {
    unref() {}
    terminate() { return Promise.resolve(); }
    postMessage({ id }) { setImmediate(() => this.emit("message", { id, out: mockPage() })); }
  },
}));
jest.mock("../../src/services/pdf-thread", () => ({ holdCanvas: () => undefined }));
jest.mock("../../src/config/logger", () => ({ logger: { warn: jest.fn(), debug: jest.fn(), info: jest.fn(), error: jest.fn() } }));
jest.mock("child_process", () => ({
  spawn: (_program, args) => {
    mockAsked.push(args);
    return mockReader(mockSays[mockAsked.length - 1]);
  },
}));
/** The reading program: it takes the picture and answers its table. */
function mockReader(answer) {
  const child = Object.assign(new EventEmitter(), { pid: process.pid, stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), kill() {} });
  child.stdin.resume().on("finish", () => child.stdout.end(answer));
  child.stdout.on("end", () => setImmediate(() => child.emit("close", 0)));
  return child;
}
jest.mock("os", () => ({ ...jest.requireActual("os"), setPriority: () => undefined }));

const { read, close } = require("../../src/services/scan-page");

/** What the program answers: every word but `without`, the first `doubtful` of them unsure. */
function table({ without = 0, doubtful = 0, word = "parole" } = {}) {
  const rows = bars.map((b, i) => (i % COLS >= COLS - 1 - without && i % COLS < COLS - 1 ? null : [5, 1, 1, 1, b.line + 1, i + 1, b.x, b.y, b.w, b.h, i < doubtful ? 30 : 95, word].join("\t")));
  return ["head", ...rows.filter(Boolean)].join("\n");
}
const page = (says, over = {}) => {
  mockSays = says;
  mockAsked.length = 0;
  return read({ key: "f", n: 1, fetchPdf: async () => Buffer.from("pdf"), ...over });
};
afterAll(close);

describe("how many times a page is read", () => {
  it("is once when a few words are doubtful and none is missing, each keeping its mark", async () => {
    const out = await page([table({ doubtful: 3 })]);
    expect([out.tries, out.bad, out.cleanFirst]).toEqual([1, false, false]);
    expect(out.words.filter((w) => w.sure < 60)).toHaveLength(3);
    expect(mockAsked[0].join(" ")).toContain("--oem 1");
  });

  it("is twice when words are missing, and the next page of that scan is read cleaned first", async () => {
    const out = await page([table({ without: 6 }), table({ doubtful: 4 })]);
    expect([out.tries, out.bad, out.cleanFirst]).toEqual([2, false, true]);
    expect(out.words).toHaveLength(bars.length);
  });

  it("is twice when many words are doubtful, and that alone never has the next one cleaned", async () => {
    const out = await page([table({ doubtful: 6 }), table()]);
    expect([out.tries, out.cleanFirst]).toEqual([2, false]);
  });

  it("is once for a page read cleaned first, while cleaning is enough", async () => {
    const out = await page([table({ doubtful: 4 })], { cleanFirst: true });
    expect([out.tries, out.cleanFirst]).toEqual([1, true]);
  });

  it("is twice when a page read cleaned first is still doubtful: it gets the plain reading too, and the surer word is kept", async () => {
    const out = await page([table({ doubtful: 12, word: "parale" }), table()], { cleanFirst: true });
    expect([out.tries, out.bad, out.cleanFirst]).toEqual([2, false, false]);
    expect(out.words.slice(0, 12).map((w) => [w.text, w.sure])).toEqual(Array(12).fill(["parole", 95]));
  });
});
