/**
 * Countries, currencies and shipped roles in the reader's language, and what a
 * company typed left as it is (lib/names.ts).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import i18n from "./i18n";
import { shippedNames } from "@shared";
import { fr } from "./i18n-dict";
import {
  SHIPPED_ROLES,
  clientCategoryName,
  countryName,
  countryTerms,
  currencyName,
  currencyTerms,
  documentTypeName,
  roleName,
  supplierCategoryName,
} from "./names";

afterEach(() => void i18n.changeLanguage("en"));

describe("in English", () => {
  it("names them as Praxis's own lists do", () => {
    expect(countryName("CI")).toBe("Côte d'Ivoire");
    expect(countryName("cm")).toBe("Cameroon");
    expect(currencyName("XAF", null)).toMatch(/CFA/);
    expect(currencyName("XAF", "CFA Franc BEAC")).toBe("CFA Franc BEAC");
    expect(roleName("Finance / Treasury")).toBe("Finance / Treasury");
  });
});

describe("in French", () => {
  beforeEach(() => void i18n.changeLanguage("fr"));

  it("names a country and a currency", () => {
    expect(countryName("CM")).toBe("Cameroun");
    expect(countryName("DE")).toBe("Allemagne");
    expect(currencyName("CAD", "Canadian Dollar")).toBe("Dollar canadien");
    // The base currency of a new company, whose name on its list is not the catalogue's.
    expect(currencyName("XAF", "CFA Franc BEAC")).toBe("Franc CFA BEAC");
    expect(currencyName("XOF")).toBe("Franc CFA BCEAO");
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

describe("a document type or a category in French", () => {
  beforeEach(() => void i18n.changeLanguage("fr"));

  // The dictionary has the types as well: the server names them inside its sentences ("Missing Taxpayer Card (NIU)").
  it("says a type the same way alone and in a sentence", () => {
    for (const [type, french] of Object.entries(shippedNames.DOCUMENT_TYPES)) expect((fr.strings as Record<string, string>)[type], type).toBe(french);
  });

  it("translates what Praxis ships, and nothing a company added", () => {
    expect(clientCategoryName("Consignee")).toBe("Destinataire");
    expect(clientCategoryName("Embassy")).toBe("Embassy");
    expect(supplierCategoryName("Shipping Line")).toBe("Compagnie maritime");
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
