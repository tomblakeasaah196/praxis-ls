/**
 * One paper is one line of the document list (year-end review, PPL-07): the tax
 * compliance certificate was there twice, under Praxis's name and under one the
 * company had typed, so every client was asked for two.
 */
"use strict";
const { paperOf } = require("@praxis/shared/rules/same-paper");
const { DOCUMENT_TYPES, sayName } = require("@praxis/shared/data/shipped-names");
const types = require("../../src/modules/master/party_document_type/party_document_type.repo");

describe("another name of the same paper", () => {
  test.each([
    "Tax Compliance Certificate (ACF)", "Attestation de Conformité Fiscale (ACF)", "ATTESTATION DE CONFORMITE FISCALE", "ACF", " acf 2026 ",
    "Attestation of Fiscal Compliance (Attestation de conformité fiscale)", "Certificat de conformité fiscale en cours de validité",
    "Steuerliche Unbedenklichkeitsbescheinigung",
  ])("%s is the ACF", (name) => expect(paperOf(name)).toBe("FISCAL_COMPLIANCE"));

  test.each([
    "Tax Residency Certificate", "Attestation de non-redevance", "Taxpayer Card (NIU)", "Tax Compliance Report", "Macfarlane guarantee", "Certificate of Incorporation", "", null,
  ])("%s is not", (name) => expect(paperOf(name)).toBeNull());

  test("no other paper Praxis ships reads as the ACF, and its name has its French", () => {
    expect(Object.keys(DOCUMENT_TYPES).filter((n) => paperOf(n))).toHaveLength(2);
    expect(sayName(DOCUMENT_TYPES, "Tax Compliance Certificate (ACF)", "fr")).toBe("Attestation de conformité fiscale (ACF)");
  });
});

describe("the document list", () => {
  const LIST = [
    { document_type_id: "acf", code: "FISCAL_COMPLIANCE", name: "Tax Compliance Certificate (ACF)", applies_to: "CLIENT", is_active: true },
    { document_type_id: "poa", code: "POWER_OF_ATTORNEY", name: "Power of Attorney", applies_to: "BOTH", is_active: true },
    { document_type_id: "old", code: "PLEDGE", name: "Pledge", applies_to: "SUPPLIER", is_active: false },
  ];
  /** A database holding LIST: answers the list, one line, and says back what is written. */
  const db = (list = LIST) => ({
    query: jest.fn(async (sql, params = []) => {
      if (/^SELECT document_type_id, code/.test(sql)) return { rows: list };
      if (/^SELECT/.test(sql)) return { rows: list.filter((r) => params.includes(r.document_type_id)) };
      return { rows: [{ document_type_id: "new" }], rowCount: 1 };
    }),
  });
  const add = (data, c = db()) => types.service.create(c, { data: { code: "X", applies_to: "CLIENT", ...data } });

  test("refuses the ACF under a second name, and says which line it is", async () => {
    await expect(add({ name: "Attestation de conformité fiscale" })).rejects.toMatchObject({
      code: "SAME_PAPER", status: 409, message: expect.stringContaining('"Tax Compliance Certificate (ACF)" is the same paper'),
    });
  });

  test("refuses any paper written twice, in English or as Praxis says it in French", async () => {
    await expect(add({ name: "power of  attorney" })).rejects.toMatchObject({ code: "SAME_PAPER" });
    await expect(add({ name: "Procuration" })).rejects.toMatchObject({ code: "SAME_PAPER" });
  });

  test("offers to activate the one that was switched off", async () => {
    await expect(add({ name: "Pledge", applies_to: "BOTH" })).rejects.toThrow(/deactivated\. Activate it instead/);
  });

  test("lets in a paper of somebody else, and one that only resembles", async () => {
    await expect(add({ name: "Tax Compliance Certificate", applies_to: "SUPPLIER" })).resolves.toBeTruthy();
    await expect(add({ name: "Attestation de non-redevance" })).resolves.toBeTruthy();
  });

  test("a list that already holds both can switch one off, and not bring it back beside the other", async () => {
    const two = [...LIST, { document_type_id: "own", code: "OUR_ACF", name: "ACF", applies_to: "CLIENT", is_active: true }];
    await expect(types.service.update(db(two), { id: "own", patch: { is_active: false } })).resolves.toBeTruthy();
    const off = two.map((r) => (r.document_type_id === "own" ? { ...r, is_active: false } : r));
    await expect(types.service.update(db(off), { id: "own", patch: { is_active: true } })).rejects.toMatchObject({ code: "SAME_PAPER" });
    // The other one switched off instead, this one may come back.
    const swapped = off.map((r) => (r.document_type_id === "acf" ? { ...r, is_active: false } : r));
    await expect(types.service.update(db(swapped), { id: "own", patch: { is_active: true } })).resolves.toBeTruthy();
  });
});
