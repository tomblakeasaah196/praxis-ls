"use strict";

/**
 * The document View page (16/12/2026).
 *
 * The page used to redraw each document from the preview's data, guessing
 * field names, and the guesses drifted: a contract's clauses arrive as
 * `articles[].html` and its person as `parties.employee_name`, and the page
 * read `articles[].body` and `party.name`, so 25 clauses showed empty and the
 * employee read "Employee —". It now shows the PDF itself. What is said BESIDE
 * it (facts, the file name, the covering email) comes from one place, and these
 * tests run every template's own sample through it.
 */

const registry = require("../../src/services/documents/templates/registry");
const facts = require("../../src/services/documents/templates/document-facts");
const view = require("../../src/modules/documents/template/template.view");

const DASHES = /\u2014|\u2013|--/;
const RECORD_TYPES = Object.values(registry.TEMPLATES).filter((t) => !t.report).map((t) => t.docType);
/** The types the View page offers Send on (client/src/components/document-view.tsx). */
const EMAILED = ["EXTRA_CHARGES", "EXTRA_CHARGE_SIMULATION", "FINAL_INVOICE", "DEPOSIT_INVOICE", "PROFORMA_ADVANCE", "QUOTATION", "PRO_FORMA", "CREDIT_NOTE", "PAYMENT_RECEIPT",
  "PURCHASE_ORDER", "DELIVERY_NOTE", "DELIVERY_SUMMARY", "TRANSIT_ORDER", "PAYSLIP", "DUNNING_LETTER"];

/** A contract as the contract engine hands it to the template. */
const CONTRACT = {
  number: null,
  status: "DRAFT",
  language: "fr",
  layout: "contract",
  title: "Contrat de travail à durée indéterminée",
  party: "Salarié",
  parties: { employee_name: "Awa Nkemelu", company_name: "Example Logistics SARL" },
  articles: [{ number: 1, title: "Engagement", html: "<p>La Société engage le Salarié.</p>" }],
  terms: { job_title: "Agent de transit", effective_on: "2027-01-04", end_on: null, gross_salary: 350000 },
  currency: "XAF",
};

describe("the file a document is saved and sent as", () => {
  test.each(RECORD_TYPES)("%s: a human name in both languages, never the type code", (docType) => {
    const data = registry.get(docType).sampleData;
    for (const lang of ["en", "fr"]) {
      const name = facts.fileName(docType, data, lang, { fallbackTitle: registry.get(docType).title });
      expect(name).toMatch(/\.pdf$/);
      expect(name).not.toContain(docType);
      expect(name).not.toMatch(/[\\/:*?"<>|]/);
      expect(name).not.toMatch(DASHES);
    }
  });

  test("type, number, who; and a draft with no number is type and who", () => {
    expect(facts.fileName("FINAL_INVOICE", { number: "FAC-2026-0042", party: { name: "Client SA" } }, "en"))
      .toBe("Invoice FAC-2026-0042, Client SA.pdf");
    expect(facts.fileName("FINAL_INVOICE", { number: "FAC-2026-0042", party: { name: "Client SA" } }, "fr"))
      .toBe("Facture FAC-2026-0042, Client SA.pdf");
    expect(facts.fileName("EMPLOYMENT_CONTRACT", CONTRACT, "en")).toBe("Contract, Awa Nkemelu.pdf");
    expect(facts.fileName("EMPLOYMENT_CONTRACT", CONTRACT, "fr")).toBe("Contrat, Awa Nkemelu.pdf");
    // What a seal covers is a piece of the id until a costing is numbered: nobody reads it.
    expect(facts.fileName("COSTING", { number: "7f3a9c1e", draft: true }, "en")).toBe("Costing.pdf");
  });

  test("characters no file system keeps are dropped", () => {
    expect(facts.fileName("PURCHASE_ORDER", { number: "BC/2026:7", party: { name: "A*B \"C\"" } }, "en"))
      .toBe("Purchase order BC 2026 7, A B C.pdf");
  });
  test("a tab or line break in a name becomes a plain space", () => {
    expect(facts.fileName("PURCHASE_ORDER", { number: "BC-1", party: { name: "Line one\nLine\ttwo" } }, "en"))
      .toBe("Purchase order BC-1, Line one Line two.pdf");
  });
});

describe("the facts beside the page", () => {
  test("a transit order's conveyance and its paper keep the names the file gives them", () => {
    const air = { conveyance: "AF 946", conveyance_label: { en: "Flight No", fr: "N° de vol" }, transport_ref: "057-1", transport_ref_label: { en: "MAWB / HAWB", fr: "MAWB / HAWB" } };
    const out = facts.facts("TRANSIT_ORDER", { client: "Client SA", ...air });
    expect(out.find((f) => f.key === "conveyance")).toMatchObject({ value: "AF 946", label: { en: "Flight No", fr: "N° de vol" } });
    expect(out.find((f) => f.key === "transport_ref")).toMatchObject({ value: "057-1", label: { en: "MAWB / HAWB" } });
    // An older snapshot has no label: the screen then says it in neutral words.
    expect(facts.facts("TRANSIT_ORDER", { client: "Client SA", conveyance: "AF 946" }).find((f) => f.key === "conveyance").label).toBeNull();
  });

  // Every type a View button opens. Certificates and the
  // org chart are not records anyone opens there.
  test.each(Object.keys(facts.TYPE_WORDS))("%s: its own sample yields facts", (docType) => {
    const out = facts.facts(docType, registry.get(docType).sampleData);
    expect(out.length).toBeGreaterThan(0);
    for (const f of out) {
      expect(f.key).toMatch(/^[a-z_]+$/);
      expect(f.value === null || f.value === undefined || f.value === "").toBe(false);
    }
  });

  test("a contract names its employee, never its party label (the 16/12 drift)", () => {
    expect(facts.partyName("EMPLOYMENT_CONTRACT", CONTRACT)).toBe("Awa Nkemelu");
    const keys = Object.fromEntries(facts.facts("EMPLOYMENT_CONTRACT", CONTRACT).map((f) => [f.key, f.value]));
    expect(keys).toMatchObject({ employee: "Awa Nkemelu", role: "Agent de transit", starts: "2027-01-04", salary: 350000 });
    expect(keys.ends).toBeUndefined();
  });

  test("an invoice says what it still owes when that is known", () => {
    const data = registry.get("FINAL_INVOICE").sampleData;
    const owed = facts.facts("FINAL_INVOICE", data, { owed: 1000 }).find((f) => f.key === "owed");
    expect(owed).toMatchObject({ value: 1000, kind: "money", currency: "XAF" });
  });
});

describe("the email each sent document goes out under", () => {
  test.each(EMAILED)("%s: subject and body in each language, filled, with no dashes", (docType) => {
    const data = registry.get(docType).sampleData;
    for (const lang of ["en", "fr"]) {
      const c = registry.emailCopy(docType, data, { language: lang, entity: { legal_name: "Example Logistics SARL" } });
      expect(c.subject).toBeTruthy();
      expect(c.body).toBeTruthy();
      expect(c.subject + c.body).not.toMatch(DASHES);
      expect(c.subject + c.body).not.toMatch(/[{}]|\[\[|\]\]/);
      expect(c.body).toContain("Example Logistics SARL");
    }
  });

  test("a payslip greets its employee and names the month in the reader's language", () => {
    const data = registry.get("PAYSLIP").sampleData;
    expect(registry.emailCopy("PAYSLIP", data, { language: "fr" }).subject).toBe("Bulletin de paie // juillet 2026");
    expect(registry.emailCopy("PAYSLIP", data, { language: "en" }).body).toMatch(/^Hello Jean Mballa,/);
  });
});

describe("Send for Signature on the View page (EMP-04 rules)", () => {
  const company = { signer_name: "A. Director", party: "INTERNAL", sign_reason: "AGREED", signed_at: "2026-12-16T10:00:00Z" };
  const person = { signer_name: "Awa Nkemelu", party: "EXTERNAL", sign_reason: "READ_APPROVED", signed_at: "2026-12-17T10:00:00Z" };

  test("a draft must be issued first", () => {
    expect(view.contractSigning("DRAFT", [], "a@example.com").blocked).toBe("NOT_ISSUED");
  });
  test("the company signs first", () => {
    expect(view.contractSigning("ISSUED", [], "a@example.com").blocked).toBe("COMPANY_FIRST");
  });
  test("it needs an address on the employee's file", () => {
    expect(view.contractSigning("ISSUED", [company], null).blocked).toBe("NO_EMAIL");
  });
  test("issued and signed by the company: it can go", () => {
    const s = view.contractSigning("ISSUED", [company], "a@example.com");
    expect(s.blocked).toBeNull();
    expect(s.company).toMatchObject({ name: "A. Director" });
    expect(s.person).toBeNull();
  });
  test("once the person has signed there is nothing to send", () => {
    expect(view.contractSigning("ISSUED", [company, person], "a@example.com").blocked).toBe("SIGNED");
    expect(view.contractSigning("SIGNED", [company, person], "a@example.com").blocked).toBe("SIGNED");
  });
  test("signed on paper: both sides read as signed, with the names HR typed", () => {
    const paper = { signed_on: "2021-06-10", signed_by_name: "Awa Nkemelu", countersigned_by_name: "A. Director" };
    const s = view.contractSigning("SIGNED", [], "a@example.com", paper);
    expect(s.person).toEqual({ name: "Awa Nkemelu", at: "2021-06-10", paper: true });
    expect(s.company).toEqual({ name: "A. Director", at: "2021-06-10", paper: true });
    expect(s.blocked).toBe("SIGNED");
  });
  test("marked Signed with nothing recorded is still signed, never 'Not yet'", () => {
    const s = view.contractSigning("SIGNED", [], null, { signed_on: null, signed_by_name: null, countersigned_by_name: null });
    expect(s.person).toEqual({ name: null, at: null, paper: true });
    expect(s.company).toEqual({ name: null, at: null, paper: true });
  });
  test("an electronic signature wins over a paper record of the same side", () => {
    const s = view.contractSigning("SIGNED", [company], null, { signed_on: "2021-06-10", signed_by_name: "Awa Nkemelu", countersigned_by_name: "B. Other" });
    expect(s.company).toMatchObject({ name: "A. Director", paper: false });
    expect(s.person).toMatchObject({ name: "Awa Nkemelu", paper: true });
  });
  test("an issued contract with no paper names is not signed by anyone", () => {
    const s = view.contractSigning("ISSUED", [], "a@example.com", { signed_on: null, signed_by_name: null, countersigned_by_name: null });
    expect(s.person).toBeNull();
    expect(s.company).toBeNull();
  });
});

// What the page says of the record itself: created, changed, approved (src/modules/record_details).
describe("the record a paper is the page of", () => {
  const ID = "0B6F0F0E-1111-4222-8333-444455556666";
  const behind = (docType) => view.recordBehind(view.refOf(docType, ID));
  const { KINDS } = require("../../src/shared/records/kinds");

  test.each([
    ["FINAL_INVOICE", "invoice"], ["CREDIT_NOTE", "invoice"], ["DEPOSIT_INVOICE", "deposit_invoice"], ["PROFORMA_ADVANCE", "advance"],
    ["QUOTATION", "quotation"], ["PRO_FORMA", "quotation"], ["PURCHASE_ORDER", "purchase_order"], ["SUPPLIER_INVOICE", "supplier_invoice"],
    ["PURCHASE_REQUEST", "purchase_request"], ["GOODS_RECEIVED", "goods_received_note"], ["GRN", "inbound"], ["TRIP_SHEET", "fleet_dispatch"],
    ["EMPLOYMENT_CONTRACT", "hr_contract"], ["ACCOUNT_OPENING", "client_application"], ["SALARY_ADVANCE_AGREEMENT", "salary_advance_request"],
  ])("%s is the page of its %s", (docType, kind) => {
    expect(behind(docType)).toEqual({ kind, id: ID.toLowerCase() });
  });

  test.each(["DELIVERY_SUMMARY", "EXTRA_CHARGES"])("%s is drawn from a file, and is not the file", (docType) => {
    expect(behind(docType)).toBeNull();
  });

  test.each(["PAYSLIP", "DUNNING_LETTER", "BANK_AUTHORISATION", "BANK_RECONCILIATION"])("%s has no record of its own", (docType) => {
    expect(behind(docType)).toBeNull();
  });

  test("whatever the paper, what it names is a kind of record whose details can be asked for", () => {
    const { hasDetails } = require("../../src/modules/record_details/record_details.service");
    const named = RECORD_TYPES.map(behind).filter(Boolean).map((r) => r.kind);
    expect(named.length).toBeGreaterThan(20);
    for (const kind of named) {
      expect(KINDS[kind]).toBeTruthy();
      expect(hasDetails(kind)).toBe(true);
    }
  });
});

describe("the history beside the page", () => {
  test("newest first, capped", () => {
    const rows = [{ at: "2026-12-01T00:00:00Z", kind: "a" }, { at: "2026-12-03T00:00:00Z", kind: "b" }, { at: "2026-12-02T00:00:00Z", kind: "c" }];
    expect(view.sortHistory(rows).map((r) => r.kind)).toEqual(["b", "c", "a"]);
    expect(view.sortHistory(rows, 2)).toHaveLength(2);
  });
});
