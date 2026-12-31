"use strict";
/**
 * A scan is read page by page, and each page is kept as it is read: a restart
 * goes on from the next one. Praxis AI is asked only for a page our own server
 * could not read twice.
 */
const mockRead = jest.fn();
let mockThere = true;
jest.mock("../../src/services/scan-page", () => ({ read: (job) => mockRead(job), available: async () => mockThere }));
jest.mock("../../src/config/logger", () => ({ logger: { warn: jest.fn(), info: jest.fn(), error: jest.fn() } }));

const { readPages, unzip, PAGES_A_JOB } = require("../../src/modules/vault/reference/reference.scan");

const FRENCH = "Le déclarant est tenu de déposer la déclaration dans les délais fixés par la présente loi et les droits sont dus par le propriétaire";
const wordsOf = (text, sure = 95) => text.split(" ").map((t, i) => ({ text: t, x: i * 10, y: 5, w: 9, h: 9, line: 0, para: "1", sure }));
const page = (text, over = {}) => ({ words: wordsOf(text), bad: false, cleanFirst: false, picture: async () => Buffer.from("jpeg"), ...over });

/** The two tables, as the repo keeps them. */
function shelf(total) {
  const file = { file_id: "f", live: true, scan_state: "reading", scan_done: 0, scan_total: total, removed_at: null };
  const pages = Array.from({ length: total }, (_, i) => ({ page: i + 1, words: "", language: null, read: false }));
  return {
    file,
    pages,
    repo: {
      file: async () => ({ ...file }),
      nextPicture: async () => pages.find((p) => !p.read) || null,
      savePicture: async (_db, _id, n, out) => {
        if (file.scan_state !== "reading") return null;
        Object.assign(pages[n - 1], { ...out, words: out.text, read: true });
        file.scan_done += 1;
        return { ...file };
      },
      pageLanguages: async () => pages.map((p) => p.language),
      languageSeen: jest.fn(async (_db, _id, l) => { file.language = l; }),
      finishScan: async () => (file.scan_state === "reading" ? Object.assign(file, { scan_state: "ready" }) : null),
      setScan: async (_db, _id, state) => { file.scan_state = state; },
      savePassages: async () => {},
      outline: async () => ({ outline: [], scan: true }),
      pages: async () => [],
      saveHeadings: async () => {},
      cutBy: async () => {},
    },
  };
}
const run = (s, over = {}) => readPages({
  repo: s.repo, tx: (db, fn) => fn(db), withDb: (fn) => fn({}), fileId: "f",
  fetchPdf: async () => Buffer.from("pdf"), ask: jest.fn(async () => null), done: jest.fn(), ...over,
});

beforeEach(() => {
  mockThere = true;
  mockRead.mockReset().mockImplementation(async () => page(FRENCH));
});

describe("reading a scan", () => {
  it("reads a few pages a job, says once that it is ready, and finds the language on the way", async () => {
    const s = shelf(PAGES_A_JOB + 1);
    const done = jest.fn();
    expect(await run(s, { done })).toMatchObject({ more: true, from: PAGES_A_JOB, read: PAGES_A_JOB, live: true });
    expect(s.repo.languageSeen).toHaveBeenCalledWith(expect.anything(), "f", "fr");
    expect(done).not.toHaveBeenCalled();
    expect(await run(s, { done })).toMatchObject({ more: false });
    expect(done).toHaveBeenCalledTimes(1);
    expect(unzip(s.pages[0].places)[0]).toEqual({ text: "Le", x: 0, y: 5, w: 9, h: 9, line: 0 });
  });

  it("goes on from the next page after a restart in the middle, never from the first", async () => {
    const s = shelf(4);
    let asked = 0;
    // The release stops the worker while page 3 is being read.
    mockRead.mockImplementation(async ({ n, fetchPdf }) => { asked += 1; if (n === 3 && asked === 3) await fetchPdf(); return page(FRENCH); });
    await expect(run(s, { fetchPdf: async () => { throw new Error("the worker stops"); } })).rejects.toThrow("the worker stops");
    expect(s.file.scan_done).toBe(2);
    mockRead.mockClear();
    await run(s);
    expect(mockRead.mock.calls.map(([job]) => job.n)).toEqual([3, 4]);
    expect(s.file.scan_state).toBe("ready");
  });

  it("stops between two pages when somebody chooses Skip", async () => {
    const s = shelf(3);
    mockRead.mockImplementation(async ({ n }) => { if (n === 2) s.file.scan_state = "skipped"; return page(FRENCH); });
    const done = jest.fn();
    expect(await run(s, { done })).toMatchObject({ more: false });
    expect(mockRead).toHaveBeenCalledTimes(2);
    expect(done).not.toHaveBeenCalled();
    expect(s.file).toMatchObject({ scan_state: "skipped", scan_done: 1 });
  });

  it("asks Praxis AI for a page our own server could not read, and for no other", async () => {
    const s = shelf(2);
    mockRead.mockImplementation(async ({ n }) => page(FRENCH, { bad: n === 2 }));
    const ask = jest.fn(async () => FRENCH.replace("délais", "délais [?]"));
    await run(s, { ask });
    expect(ask).toHaveBeenCalledTimes(1);
    expect(s.pages[0]).toMatchObject({ origin: "scan", unsure: null });
    // It could not read one word either: the page is searched, and stays marked.
    expect(s.pages[1]).toMatchObject({ origin: "ai", unsure: "words", words: expect.not.stringContaining("[?]") });
  });

  it("marks a page Praxis AI may not read, answers about another page, or reads with other figures", async () => {
    const FIGURES = `${FRENCH} taux 25`;
    const s = shelf(3);
    mockRead.mockImplementation(async () => page(FIGURES, { bad: true }));
    const answers = [null, "A completely different page about warehouses and nothing else at all", FIGURES.replace("25", "35")];
    await run(s, { ask: async () => answers.shift() });
    expect(s.pages.map((p) => [p.origin, p.unsure])).toEqual([["scan", "words"], ["scan", "words"], ["ai", "figures"]]);
  });

  it("marks the one word it is not sure of, and a whole page that cannot be read at all, and goes on", async () => {
    const s = shelf(3);
    mockRead.mockImplementation(async ({ n }) => {
      if (n === 1) return { ...page(FRENCH), words: wordsOf(`${FRENCH} 4000`).map((w) => (w.text === "4000" ? { ...w, sure: 30 } : w)) };
      if (n === 2) throw new Error("The page took too long to read");
      return page(FRENCH);
    });
    await run(s);
    expect(s.pages.map((p) => p.unsure)).toEqual([null, "words", null]);
    expect(unzip(s.pages[0].places).filter((w) => w.doubtful).map((w) => w.text)).toEqual(["4000"]);
    expect(s.file.scan_state).toBe("ready");
  });

  it("keeps the few words a page has of its own when the picture says no more", async () => {
    const s = shelf(1);
    s.pages[0].words = "Page 12";
    mockRead.mockImplementation(async () => page(""));
    await run(s);
    expect(s.pages[0]).toMatchObject({ words: "Page 12", origin: "file", places: null });
  });

  it("says a scan cannot be made searchable where the reading program is not installed", async () => {
    mockThere = false;
    const s = shelf(2);
    expect(await run(s)).toMatchObject({ more: false });
    expect(s.file.scan_state).toBe("failed");
    expect(mockRead).not.toHaveBeenCalled();
  });
});
