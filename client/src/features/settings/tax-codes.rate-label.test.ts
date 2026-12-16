/**
 * A tax code's rate summary reads in the reader's language: the English build
 * printed "barème" in the Current Rate column, and the French build "cap" and
 * "risk classes" (Master Data money chapter, 15/12/2026).
 */
import { afterEach, describe, expect, it } from "vitest";
import i18n from "@/lib/i18n";
import { rateLabel } from "./tax-codes";

const irpp = { rate_percent: null, brackets: { annual_brackets: [{ upto: 2000000, rate: 10 }] } };
const cnps = { rate_percent: 4.2, brackets: { cap_xaf: 750000 } };
const injury = { rate_percent: 2.5, brackets: { risk_classes: { A: 1.75 } } };

afterEach(async () => {
  await i18n.changeLanguage("en");
});

describe("rateLabel", () => {
  it("is English in the English build", () => {
    expect(rateLabel(irpp as never)).toBe("progressive scale");
    expect(rateLabel(cnps as never)).toBe("4.2% · cap 750,000");
    expect(rateLabel(injury as never)).toBe("2.5% · risk classes");
  });

  it("is French in the French build", async () => {
    await i18n.changeLanguage("fr");
    expect(rateLabel(irpp as never)).toBe("barème progressif");
    expect(rateLabel(cnps as never)).toMatch(/^4,2\s?% · plafond 750\s000$/);
    expect(rateLabel(injury as never)).toMatch(/· classes de risque$/);
  });
});
