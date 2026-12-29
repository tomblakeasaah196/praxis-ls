import { describe, it, expect } from "vitest";
import { fitCount, fitRow, givesWay } from "./ribbon-fit";

/**
 * Row B shows the destinations that fit and the menu holds the rest (lead
 * check of #841: Settings' "Module Catalogue" drew over its Overview link at
 * 1278px). The browser half, the real widths, is e2e/layout.spec.ts.
 */
describe("row B's fit", () => {
  it("shows everything when everything fits, with no room kept for a menu", () => {
    // 3 x 100 + 2 gaps of 2 = 304
    expect(fitCount([100, 100, 100], 304, 36)).toBe(3);
  });

  it("keeps room for the menu once something has to go", () => {
    // 303 cannot hold all three; two (202) plus the gap and menu (4 + 36) is 242
    expect(fitCount([100, 100, 100], 303, 36)).toBe(2);
    expect(fitCount([100, 100, 100], 241, 36)).toBe(1);
  });

  it("can hide every destination, the menu still holding them", () => {
    expect(fitCount([100, 100], 50, 36)).toBe(0);
  });

  it("keeps the page you are on in the row, in the place of the last one that fits", () => {
    const five = [100, 100, 100, 100, 100];
    // Three and the menu take 344; the fifth is the page open.
    expect(fitRow(five, 344, 36, 4)).toEqual([0, 1, 4]);
    // Already among the first: nothing moves. Nowhere in particular: the same row.
    expect(fitRow(five, 344, 36, 1)).toEqual([0, 1, 2]);
    expect(fitRow(five, 344, 36, -1)).toEqual([0, 1, 2]);
    expect(fitRow(five, 508, 36, 4)).toEqual([0, 1, 2, 3, 4]);
  });

  it("a long name takes the room of two, and one too long for the row stays in the menu", () => {
    expect(fitRow([100, 100, 100, 190], 344, 36, 3)).toEqual([0, 3]);
    expect(fitRow([100, 100, 100, 190], 235, 36, 3)).toEqual([3]);
    expect(fitRow([100, 100, 100, 190], 200, 36, 3)).toEqual([0]);
  });

  it("the link to the area's own page gives way only when every destination then shows", () => {
    // Three take 304.
    expect(givesWay([100, 100, 100], 304, 150)).toBe(false); // they show already
    expect(givesWay([100, 100, 100], 250, 150)).toBe(true);
    expect(givesWay([100, 100, 100], 250, 50)).toBe(false); // it would go for nothing
    expect(givesWay([100, 100, 100], 250, 0)).toBe(false);
  });

  it("offers everything when there is nothing to measure against", () => {
    expect(fitCount([100, 100], 0, 36)).toBe(2);
    expect(fitCount([], 500, 36)).toBe(0);
  });
});
