import { describe, it, expect } from "vitest";
import { fitCount } from "./ribbon";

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

  it("offers everything when there is nothing to measure against", () => {
    expect(fitCount([100, 100], 0, 36)).toBe(2);
    expect(fitCount([], 500, 36)).toBe(0);
  });
});
