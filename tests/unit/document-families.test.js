"use strict";
/**
 * Every kind of paper has its family (LAN-01).
 *
 * The admin console allows a company English, French or both per family. A
 * document type nobody placed follows no choice, so this suite is red the day
 * one is added without its line in services/documents/templates/families.js.
 */
const gate = require("../../scripts/check-document-families");
const families = require("../../src/services/documents/templates/families");
const { paperLanguages } = require("@praxis/shared");

const found = gate.inputs();

test("the repository as it stands: every document type has its family", () => {
  expect(gate.problems(found)).toEqual([]);
});

describe("a new kind of paper with no family is refused", () => {
  test("as a template", () => {
    expect(gate.problems({ ...found, templates: [...found.templates, "NEW_PAPER"] }))
      .toEqual(["The template NEW_PAPER has no family."]);
  });
  test("as a vault document type", () => {
    expect(gate.problems({ ...found, vaultTypes: [...found.vaultTypes, "NEW_PAPER"] }))
      .toEqual([expect.stringContaining("The document type NEW_PAPER has no family")]);
  });
  test("as a file that prints a page of its own", () => {
    expect(gate.problems({ ...found, files: [...found.files, "src/modules/x/x.pdf.js"] }))
      .toEqual([expect.stringContaining("src/modules/x/x.pdf.js prints a page")]);
  });
  test("a name every object has is not a family", () => {
    expect(gate.problems({ ...found, templates: [...found.templates, "constructor"] })).toHaveLength(1);
    expect(families.familyOf("constructor")).toBeNull();
    expect(families.familyOf(null)).toBeNull();
  });
});

test("a family that does not exist, and a line nothing prints any more, are refused too", () => {
  const PAPERS = { ...families.PAPERS, QUOTATION: "SALES", GONE: "BUSINESS" };
  expect(gate.problems({ ...found, families: { ...families, PAPERS } })).toEqual([
    "QUOTATION names the family SALES, which does not exist.",
    "GONE has a family and nothing prints it any more. Take the line out.",
  ]);
});

/* The owner's answers of 26/12/2026, so nobody moves one by accident. */
test.each([
  ["INTERNAL", ["SUPPLIER_INVOICE", "CASH_REQUEST", "REGIE_ADVANCE", "BANK_RECONCILIATION", "RECONCILIATION_STATEMENT", "dossier_360", "cash_position", "ORG_CHART"]],
  ["BUSINESS", ["BANK_AUTHORISATION", "SIGNATURE_CERTIFICATE", "COMMS_CERTIFIED_EXPORT", "MAIL_CERTIFIED_COPY", "QUOTATION", "TRANSIT_ORDER"]],
  ["STAFF", ["EMPLOYMENT_CONTRACT", "PAYSLIP", "SALARY_ADVANCE_AGREEMENT"]],
  ["OFFICIAL", ["income_statement", "balance_sheet", "VAT_RETURN", "CNPS_DECLARATION"]],
])("%s", (family, types) => {
  for (const t of types) expect([t, families.familyOf(t)]).toEqual([t, family]);
});

test("the shared rule: nothing usable is both, one is one, and the order is fixed", () => {
  const { allowedLanguages, onlyLanguage } = paperLanguages;
  for (const nothing of [null, undefined, [], ["de"], "en", {}]) {
    expect(allowedLanguages(nothing)).toEqual(["en", "fr"]);
    expect(onlyLanguage(nothing)).toBeNull();
  }
  expect(allowedLanguages(["FR", "en", "fr"])).toEqual(["en", "fr"]);
  expect(onlyLanguage(["FR"])).toBe("fr");
  expect(onlyLanguage(["en", "de"])).toBe("en");
});
