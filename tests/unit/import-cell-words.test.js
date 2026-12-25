/**
 * "BANK", "MOBILE_MONEY", "CONDITIONALLY_REQUIRED": the words a cell of a
 * template takes. The French template has its own, and a refused row lists them
 * ("Payment methods "Card" is not one of BANK, MOBILE_MONEY, CASH, CHEQUE"), so
 * the screen has to say each the very way the template does, or the reader
 * types a word the file will refuse again. The dictionary holds them under the
 * code and "_cell".
 */
"use strict";

const { columnsFor } = require("../../src/modules/master/_shared/party.import.columns");
const { IMPORT_COLUMNS } = require("../../src/modules/master/financial_dictionary/financial_dictionary.rules");
const { readDictionary } = require("../../scripts/french/dictionary");

const { entries } = readDictionary().fr.strings;
/** YES and NO have a sentence of their own: "No NIU "maybe" is not YES or NO". */
const parties = ["client", "supplier"].flatMap(columnsFor).filter((c) => c.list && !c.list.includes("YES"));
const templates = [
  ...parties.flatMap((c) => c.list.map((code, i) => [c.header, code, (c.fr.list || c.list)[i]])),
  ...IMPORT_COLUMNS.filter((c) => c.enum).flatMap((c) => c.enum.map((code) => [c.header, code, (c.fr.words || {})[code] || code])),
];

test("there are lists to check", () => expect(templates.length).toBeGreaterThan(20));

test.each(templates)("%s: %s is said as its template writes it, %s", (_column, code, word) => {
  const said = entries.get(`${code}_cell`);
  // A name is the same in both languages: MTN, ORANGE.
  expect(said ? said.value : code).toBe(word);
});
