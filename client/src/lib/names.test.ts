/**
 * Countries, currencies and shipped roles in the reader's language, and what a
 * company typed left as it is (lib/names.ts).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import i18n from "./i18n";
import { fr } from "./i18n-dict";
import {
  SHIPPED_DOCUMENT_TYPES,
  SHIPPED_ROLES,
  countryName,
  countryTerms,
  currencyName,
  currencyTerms,
  documentTypeName,
  roleName,
} from "./names";

afterEach(() => void i18n.changeLanguage("en"));

describe("in English", () => {
  it("names them as Praxis's own lists do", () => {
    expect(countryName("CI")).toBe("Côte d'Ivoire");
    expect(countryName("cm")).toBe("Cameroon");
    expect(currencyName("XAF", null)).toMatch(/CFA/);
    expect(roleName("Finance / Treasury")).toBe("Finance / Treasury");
  });
});

describe("in French", () => {
  beforeEach(() => void i18n.changeLanguage("fr"));

  it("names a country and a currency", () => {
    expect(countryName("CM")).toBe("Cameroun");
    expect(countryName("DE")).toBe("Allemagne");
    expect(currencyName("CAD", "Canadian Dollar")).toBe("Dollar canadien");
  });

  it("keeps a currency's name when somebody at the company typed it", () => {
    expect(currencyName("USD", "Dollar for customs")).toBe("Dollar for customs");
  });

  it("shows a code nobody knows as itself, and nothing for no code", () => {
    expect(countryName("ZZZ")).toBe("ZZZ");
    expect(countryName(null)).toBe("");
  });

  it("translates every role Praxis ships, and none a company named", () => {
    for (const role of SHIPPED_ROLES) {
      expect(role in fr.strings, `"${role}" has no French`).toBe(true);
      expect(roleName(role)).toBe((fr.strings as Record<string, string>)[role]);
    }
    expect(roleName("Driver")).toBe("Driver");
    expect(roleName(undefined)).toBe("");
  });
});

describe("a document type in French", () => {
  beforeEach(() => void i18n.changeLanguage("fr"));

  it("translates every type Praxis ships, and none a company added", () => {
    for (const type of SHIPPED_DOCUMENT_TYPES) expect(type in fr.strings, `"${type}" has no French`).toBe(true);
    expect(documentTypeName("Trade Register Extract (RCCM / K-bis)")).toBe("Extrait du registre du commerce (RCCM / Kbis)");
    expect(documentTypeName("Port gate pass")).toBe("Port gate pass");
    expect(documentTypeName(null)).toBe("");
  });
});

describe("a search box", () => {
  it("finds a country and a currency by either name, without accents", () => {
    for (const word of ["germany", "allemagne", "de"]) expect(countryTerms("DE")).toContain(word);
    for (const word of ["euro", "eur"]) expect(currencyTerms("EUR")).toContain(word);
    expect(countryTerms("SN")).toContain("senegal");
  });
});
