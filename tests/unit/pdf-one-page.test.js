/**
 * A one-page instrument prints on one page (owner, 4 Dec 2026: "PAYSLIP IS ONE
 * PAGE"). The template's height model is the first line; pdf.service's backstop
 * is the second: a document made of `.doc > .sheet` whose PDF has more pages
 * than sheets has its `--k` tightened a step and is printed again.
 */
"use strict";

const { holdToSheets, pdfPageCount, paperOf } = require("../../src/services/pdf.service");
const { FIT_FLOOR, shell, mergeCfg } = require("../../src/services/documents/templates/kit");

const pdfOf = (pages) => Buffer.from("%PDF-1.4\n" + Array.from({ length: pages }, (_, i) => `${i + 3} 0 obj << /Type /Page /Parent 2 0 R >>`).join("\n") + "\n2 0 obj << /Type /Pages /Count " + pages + " >>");

/** A fake page: `sheets` sheets that fit once `--k` is at or below `fitsAt`, one page too many until then. */
function fakePage({ k = 0.77, fitsAt = 0.75, sheets = 1 } = {}) {
  const state = { k, prints: 0, ks: [] };
  const page = {
    // The backstop's two evaluate calls: read the sheets and --k (no argument), set --k (one).
    evaluate: async (_fn, next) => {
      if (next === undefined) return sheets ? { sheets, k: state.k } : null;
      state.k = next;
      state.ks.push(next);
      return undefined;
    },
  };
  const print = async () => {
    state.prints += 1;
    return pdfOf((sheets || 1) + (state.k <= fitsAt ? 0 : 1));
  };
  return { page, print, state };
}

describe("pdfPageCount", () => {
  test("counts page objects, not the page tree", () => {
    expect(pdfPageCount(pdfOf(1))).toBe(1);
    expect(pdfPageCount(pdfOf(2))).toBe(2);
  });
});

describe("the paper", () => {
  test("a document prints on the paper Document Templates chose for it, A4 by default", () => {
    const of = (cfg) => paperOf(shell("T", "<p>x</p>", mergeCfg({}, cfg)));
    expect(of({})).toBe("A4");
    expect(of({ paper: "A4" })).toBe("A4");
    expect(of({ paper: "Letter" })).toBe("Letter");
    expect(paperOf("<p>no page rule at all</p>")).toBe("A4");
  });
});

describe("holdToSheets", () => {
  test("a page that already fits is printed once and not touched", async () => {
    const { page, print, state } = fakePage({ k: 0.7 });
    const pdf = await holdToSheets(page, print);
    expect(pdfPageCount(pdf)).toBe(1);
    expect(state.prints).toBe(1);
    expect(state.ks).toEqual([]);
  });

  test("a one-page sheet that spills is tightened until it fits", async () => {
    const { page, print, state } = fakePage({ k: 0.771, fitsAt: 0.75 });
    const pdf = await holdToSheets(page, print);
    expect(pdfPageCount(pdf)).toBe(1);
    expect(state.ks.length).toBeGreaterThan(0);
    expect(state.k).toBeLessThanOrEqual(0.75);
    // Each step is small: the page shrinks by what it needs, not by a lot.
    expect(state.ks[0]).toBeCloseTo(0.748, 3);
  });

  test("a document laid over three sheets prints on three pages, never four", async () => {
    const { page, print, state } = fakePage({ k: 0.9, fitsAt: 0.88, sheets: 3 });
    const pdf = await holdToSheets(page, print);
    expect(pdfPageCount(pdf)).toBe(3);
    expect(state.ks).toEqual([0.873]);
  });

  test("a long document that already prints on its sheets is not touched", async () => {
    const { page, print, state } = fakePage({ k: 0.7, sheets: 2 });
    const pdf = await holdToSheets(page, print);
    expect(pdfPageCount(pdf)).toBe(2);
    expect(state.prints).toBe(1);
    expect(state.ks).toEqual([]);
  });

  test("a document with no sheets may run to several pages", async () => {
    const { page, print, state } = fakePage({ sheets: 0 });
    const pdf = await holdToSheets(page, print);
    expect(pdfPageCount(pdf)).toBe(2);
    expect(state.prints).toBe(1);
  });

  test("never goes below the kit's floor", async () => {
    const { page, print, state } = fakePage({ k: 0.4, fitsAt: 0.1 });
    await holdToSheets(page, print);
    expect(Math.min(...state.ks)).toBe(FIT_FLOOR);
  });
});
