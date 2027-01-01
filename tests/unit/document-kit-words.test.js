"use strict";

/**
 * The document kit's figures and amounts in words.
 *
 * WHY THE WORDS TESTS ARE BYTE-LEVEL. The amount in words goes on the PO,
 * supplier invoice and invoice family — OHADA commercial documents a client and
 * a bank both read. A currency with no subdivision (XAF, `currency.decimals = 0`)
 * must NOT print a "/100" fraction, and French hundreds must follow the
 * cent/cents rule ("deux cents", "deux cent trois", "deux cent mille"). The
 * legacy (`print-po.php` `numberToWords`) was English-only and always appended
 * "AND 00 CENTS", which is wrong for XAF.
 */

const k = require("../../src/services/documents/templates/kit");

describe("amount in words", () => {
  test("zero-decimal currency omits the /100 fraction", () => {
    expect(k.words(1233900, "en", 0)).toBe(
      "ONE MILLION TWO HUNDRED THIRTY-THREE THOUSAND NINE HUNDRED",
    );
    expect(k.words(1233900, "fr", 0)).toBe(
      "UN MILLION DEUX CENT TRENTE-TROIS MILLE NEUF CENTS",
    );
    // No " AND 00/100" or " ET 00/100" tail.
    expect(k.words(1233900, "en", 0)).not.toMatch(/\/100/);
    expect(k.words(1233900, "fr", 0)).not.toMatch(/\/100/);
  });

  test("two-decimal currency keeps the /100 fraction", () => {
    expect(k.words(1234.56, "en", 2)).toBe("ONE THOUSAND TWO HUNDRED THIRTY-FOUR AND 56/100");
    expect(k.words(1234.5, "fr", 2)).toBe("MILLE DEUX CENT TRENTE-QUATRE ET 50/100");
  });

  test("defaults to two decimals (backward compatible)", () => {
    expect(k.words(100, "en")).toBe("ONE HUNDRED AND 00/100");
  });

  test("French hundreds follow the cent/cents rule", () => {
    expect(k.words(200, "fr", 0)).toBe("DEUX CENTS");
    expect(k.words(233, "fr", 0)).toBe("DEUX CENT TRENTE-TROIS");
    expect(k.words(101, "fr", 0)).toBe("CENT UN");
    expect(k.words(900000, "fr", 0)).toBe("NEUF CENT MILLE");
    expect(k.words(200200, "fr", 0)).toBe("DEUX CENT MILLE DEUX CENTS");
  });

  test("French millions are a noun: they take an s, and so do the cents and vingts before them", () => {
    expect(k.words(1000000, "fr", 0)).toBe("UN MILLION");
    expect(k.words(4284973, "fr", 0)).toBe("QUATRE MILLIONS DEUX CENT QUATRE-VINGT-QUATRE MILLE NEUF CENT SOIXANTE-TREIZE");
    expect(k.words(200000000, "fr", 0)).toBe("DEUX CENTS MILLIONS");
    expect(k.words(80000000, "fr", 0)).toBe("QUATRE-VINGTS MILLIONS");
    expect(k.words(3000000000, "fr", 0)).toBe("TROIS MILLIARDS");
    expect(k.words(4284973, "en", 0)).toBe("FOUR MILLION TWO HUNDRED EIGHTY-FOUR THOUSAND NINE HUNDRED SEVENTY-THREE");
  });

  test("French eighties and seventies are spelled as they are said", () => {
    expect(k.words(80, "fr", 0)).toBe("QUATRE-VINGTS");
    expect(k.words(80000, "fr", 0)).toBe("QUATRE-VINGT MILLE");
    expect(k.words(81, "fr", 0)).toBe("QUATRE-VINGT-UN");
    expect(k.words(71, "fr", 0)).toBe("SOIXANTE ET ONZE");
    expect(k.words(91, "fr", 0)).toBe("QUATRE-VINGT-ONZE");
    expect(k.words(21, "fr", 0)).toBe("VINGT ET UN");
    expect(k.words(1000, "fr", 0)).toBe("MILLE");
  });

  test("a whole number of millions is joined to its currency with DE", () => {
    const fr = (n, unit) => k.wordsWithUnit(k.words(n, "fr", 0), unit, "fr");
    expect(fr(2000000, "FRANCS CFA")).toBe("DEUX MILLIONS DE FRANCS CFA");
    expect(fr(1000000, "EUROS")).toBe("UN MILLION D'EUROS");
    expect(fr(2500000, "FRANCS CFA")).toBe("DEUX MILLIONS CINQ CENT MILLE FRANCS CFA");
    expect(k.wordsWithUnit(k.words(2000000, "en", 0), "CFA FRANCS", "en")).toBe("TWO MILLION CFA FRANCS");
    expect(k.wordsWithUnit("deux millions", "francs CFA", "fr")).toBe("deux millions de francs CFA");
  });
});

describe("money symbol + decimals from cfg.currencies", () => {
  const cfg = { currencies: { XAF: { symbol: "FCFA", decimals: 0 }, USD: { symbol: "$", decimals: 2 } } };

  test("renders the currency symbol when a catalogue is present", () => {
    expect(k.money(1233900, "XAF", cfg)).toContain("FCFA");
    expect(k.money(1234.56, "USD", cfg)).toContain("$");
    expect(k.money(1234.56, "USD", cfg)).not.toContain("USD");
  });

  test("honours the currency's decimals (0 for XAF, 2 for USD)", () => {
    // fr-FR groups with a narrow no-break space (U+202F); assert the shape, not
    // the exact separator byte.
    expect(k.money(1234.5, "XAF", cfg)).toMatch(/1[ \u202f]235 FCFA$/); // 0 decimals → rounded to integer
    expect(k.money(1234.56, "USD", cfg)).toMatch(/1[ \u202f]234,56 \$$/);
    expect(k.money(1234.5, "XAF", cfg)).not.toMatch(/\./); // no ".50" fraction for XAF
  });

  test("falls back to the code when no catalogue is passed", () => {
    expect(k.money(1234.56, "USD")).toContain("USD");
  });
});

describe("one franc, no franc, two francs (INV-23)", () => {
  const { amountInWords } = require("../../src/services/documents/templates/sheet");
  const payslip = require("../../src/services/documents/templates/registry").get("PAYSLIP");
  const contract = require("../../src/modules/hr/hr_contract/library/fields");
  const fr = (n, ccy = "XAF") => amountInWords(n, ccy, { language: "fr" });
  const en = (n, ccy = "XAF") => amountInWords(n, ccy, { language: "en" });

  test("French keeps the singular below two", () => {
    expect(fr(0)).toBe("ZÉRO FRANC CFA");
    expect(fr(1)).toBe("UN FRANC CFA");
    expect(fr(2)).toBe("DEUX FRANCS CFA");
    expect(fr(-1)).toBe("MOINS UN FRANC CFA");
    expect(fr(1000000)).toBe("UN MILLION DE FRANCS CFA");
    // What is printed decides, not the cents that are not.
    expect(fr(1.6)).toBe("DEUX FRANCS CFA");
    expect(fr(1.5, "EUR")).toBe("UN ET 50/100 EURO");
    expect(fr(0, "USD")).toBe("ZÉRO ET 00/100 DOLLAR AMÉRICAIN");
  });

  test("English has one, and the plural for everything else", () => {
    expect(en(0)).toBe("ZERO CFA FRANCS");
    expect(en(1)).toBe("ONE CFA FRANC");
    expect(en(2)).toBe("TWO CFA FRANCS");
    expect(en(1.5, "EUR")).toBe("ONE AND 50/100 EUROS");
  });

  test("the payslip and the employment contract say the same", () => {
    const slip = (net_pay, language) => {
      const data = { ...payslip.sampleData, slip: { ...payslip.sampleData.slip, net_pay } };
      return payslip.build(data, k.mergeCfg({}, { language }), { legal_name: "Example SARL" }, null);
    };
    expect(slip(0, "fr")).toContain("ZÉRO FRANC CFA");
    expect(slip(1, "fr")).toContain("UN FRANC CFA");
    expect(slip(2, "fr")).toContain("DEUX FRANCS CFA");
    expect(slip(1, "en")).toContain("ONE CFA FRANC");
    expect(contract.amountInWords(0, "XAF", "fr")).toBe("zéro franc CFA");
    expect(contract.amountInWords(1, "XAF", "en")).toBe("one CFA franc");
    expect(contract.amountInWords(250000, "XAF", "fr")).toBe("deux cent cinquante mille francs CFA");
  });
});
