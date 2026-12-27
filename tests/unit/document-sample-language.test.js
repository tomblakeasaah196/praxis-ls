/**
 * The examples in Settings › Document Templates are in ONE language, the
 * preview's (LNG-01): a sample is written once, and sample-language.js holds the
 * other language of each of its sentences.
 *
 * If a test here names a sentence, a sample gained or changed a text: add the
 * pair [English, French] to WORDS in sample-language.js, or, when it is a name,
 * a place or a reference that reads the same in both, add it to SAME below.
 */
"use strict";

const { TEMPLATES } = require("../../src/services/documents/templates/registry");
const { sampleIn, WORDS } = require("../../src/services/documents/templates/sample-language");
const { COMPANY } = require("../../src/services/documents/templates/sample-records");
const kit = require("../../src/services/documents/templates/kit");
const { text } = require("../helpers/printed-paper");

/** Names, places and references: the same in both languages. */
const SAME = [
  /^Exemple\b/, /^\d+ rue /, /^Quai \d/, /^RCS /, /@example\.com/, /example\.com/, /^[\w-]+\.pdf$/, /^application\//,
  /^(Douala|Yaoundé|N'Djamena|Antwerp|Shanghai|Kribi|Marseille|France|Finance|Zone A|Africa\/Douala)( \([A-Z]+\))?$/, /, Douala$/,
  /^(Jean Mballa|Awa Mbarga|Paul Fotso|Paul Ekwalla|Claire Martin|Aïcha Ndongo|Samuel Ndongo|Paul Ebogo|Brice Tchana|Claire Mbarga|Joseph Nkou)(, Aïcha Ndongo)?$/,
  /^Mme Ngo Bassa, /, /^Afriland First Bank /, /^[0-9a-f]{64}$/, /^[a-z]+(_[a-z]+)*[:.][\w.]+$/, /^d-/, /^req-/, /^REC-/, /^[a-z]+$/,
  /^Client Exemple SA$/, /^Maersk$/,
];
const isWords = (value) => /[A-Za-zÀ-ÿ]{3}/.test(value) && !/^[A-Z0-9_\-/ .:]+$/.test(value);

/** Every text of a record as [path, text], without those that already hold both languages; the key of a shipment's fact is no text. */
function texts(value, path = "", out = []) {
  if (typeof value === "string") {
    if (!/\.(fr|en)$|_(fr|en)$|\.shipment\.facts\[\d+\]\.key$/.test(path)) out.push([path, value]);
  } else if (Array.isArray(value)) value.forEach((inner, i) => texts(inner, `${path}[${i}]`, out));
  else if (value && typeof value === "object") Object.entries(value).forEach(([key, inner]) => texts(inner, `${path}.${key}`, out));
  return out;
}

const TYPES = Object.keys(TEMPLATES);

describe("a sample is read in one language", () => {
  test.each(TYPES)("%s: every sentence has its English and its French", (type) => {
    const english = texts(sampleIn(TEMPLATES[type].sampleData, "en"));
    const french = texts(sampleIn(TEMPLATES[type].sampleData, "fr"));
    const oneLanguage = english
      .filter(([, value], i) => value === french[i][1] && isWords(value) && !SAME.some((same) => same.test(value)))
      .map(([path, value]) => `${path}: ${value}`);
    expect(oneLanguage).toEqual([]);
  });

  test("each sentence is written once on each side, and some sample uses it", () => {
    const [english, french] = [WORDS.map(([en]) => en), WORDS.map(([, fr]) => fr)];
    expect(new Set(english).size).toBe(english.length);
    expect(new Set(french).size).toBe(french.length);
    const used = new Set(TYPES.flatMap((type) => texts(TEMPLATES[type].sampleData).map(([, value]) => value)));
    expect(WORDS.filter(([en, fr]) => !used.has(en) && !used.has(fr)).map(([en]) => en)).toEqual([]);
  });

  test("an example that names the company names the one whose letterhead it prints on", () => {
    const named = TYPES.filter((type) => JSON.stringify(TEMPLATES[type].sampleData).includes(COMPANY));
    expect(named).toEqual(expect.arrayContaining(["EMPLOYMENT_CONTRACT", "SALARY_ADVANCE_AGREEMENT", "BANK_AUTHORISATION"]));
    for (const type of named) {
      const said = JSON.stringify(sampleIn(TEMPLATES[type].sampleData, "fr", "Société du Papier SA"));
      expect(said).toContain("Société du Papier SA");
      expect(said).not.toContain(COMPANY);
    }
  });

  test("the sample itself is left as it was", () => {
    const before = JSON.stringify(TEMPLATES.PURCHASE_ORDER.sampleData);
    sampleIn(TEMPLATES.PURCHASE_ORDER.sampleData, "en");
    expect(JSON.stringify(TEMPLATES.PURCHASE_ORDER.sampleData)).toBe(before);
  });

  test("a record that names its language says the one it is shown in", () => {
    expect(sampleIn(TEMPLATES.EMPLOYMENT_CONTRACT.sampleData, "fr").language).toBe("fr");
    expect(sampleIn(TEMPLATES.EMPLOYMENT_CONTRACT.sampleData, "en").language).toBe("en");
    expect(sampleIn(TEMPLATES.PURCHASE_ORDER.sampleData, "fr")).not.toHaveProperty("language");
  });

  test("the page reads in that language", () => {
    const page = (type, language) => {
      const cfg = { ...kit.defaults(), language };
      return text(TEMPLATES[type].build(sampleIn(TEMPLATES[type].sampleData, language), cfg, { legal_name: "Tenant SARL" }, null));
    };
    expect(page("PURCHASE_ORDER", "en")).toContain("Haulage, Douala to Yaoundé");
    expect(page("PURCHASE_ORDER", "en")).not.toMatch(/Manutention|Livraison|Entrepôt/);
    expect(page("PURCHASE_ORDER", "fr")).toContain("Transport Douala, Yaoundé");
    expect(page("SOP_DOCUMENT", "en")).toContain("Tick the goods against the packing list.");
    expect(page("TRANSIT_ORDER", "fr")).toContain("Prévenir le client 24 heures avant.");
    expect(page("SIGNATURE_CERTIFICATE", "en")).toContain("11/03/2026 10:14:02 GMT+1 · 09:14:02 UTC");
    expect(page("SIGNATURE_CERTIFICATE", "fr")).toContain("11/03/2026 10:14:02 UTC+1 · 09:14:02 UTC");
    expect(page("EMPLOYMENT_CONTRACT", "fr")).toContain("Le présent contrat est conclu pour une durée indéterminée");
  });
});
