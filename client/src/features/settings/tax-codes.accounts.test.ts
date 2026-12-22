/**
 * Which accounts a tax code may name. 4111 and 4011 are headings as soon as they
 * have a first client or supplier, and the picker then stopped offering the very
 * account every VAT code debits (22/12/2026).
 */
import { describe, expect, it } from "vitest";
import { canPostTaxTo } from "./tax-codes";

describe("canPostTaxTo", () => {
  it("offers a postable account", () => {
    expect(canPostTaxTo({ code: "4432", is_postable: true })).toBe(true);
  });
  it.each(["4111", "4011"])("offers %s although it holds the parties' own accounts", (code) => {
    expect(canPostTaxTo({ code, is_postable: false })).toBe(true);
  });
  it.each(["44", "52", "62"])("does not offer the heading %s", (code) => {
    expect(canPostTaxTo({ code, is_postable: false })).toBe(false);
  });
});
