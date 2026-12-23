/** Money and quantities as a client reads them, on the website and in the portal. */
import { afterEach, describe, expect, it } from "vitest";
import { setLang } from "./i18n";
import { money, quantity } from "./format";

const read = (s: string) => s.replace(/\u00a0/g, " ");
afterEach(() => setLang("en"));

describe("money", () => {
  it("prints francs whole, as the documents do, and other currencies with their cents", () => {
    setLang("en");
    expect(read(money(1250000, "XAF"))).toBe("1,250,000 XAF");
    expect(read(money("6500.5", "EUR"))).toBe("6,500.50 EUR");
    expect(money(null)).toBe("—");
  });

  it("groups French figures with a space every font draws", () => {
    setLang("fr");
    expect(money(4284973, "XAF")).toBe("4\u00a0284\u00a0973\u00a0XAF");
  });
});

it("prints a quantity as typed", () => {
  setLang("fr");
  expect(quantity(2)).toBe("2");
  expect(quantity(2.5)).toBe("2,5");
});
