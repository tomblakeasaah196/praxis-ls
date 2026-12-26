/**
 * One paper is one line of the document list (year-end review, PPL-07): the tax
 * compliance certificate was there twice, under Praxis's name and under one the
 * company had typed, so every client was asked for two. The same goes for every
 * paper with a name in each language: "Procuration" is a Power of Attorney.
 */
"use strict";
const { paperOf } = require("@praxis/shared/rules/same-paper");
const { DOCUMENT_TYPES, sayName } = require("@praxis/shared/data/shipped-names");
const types = require("../../src/modules/master/party_document_type/party_document_type.repo");
const { planJoins, formAfter } = require("../../src/modules/master/party_document_type/party_document_type.join");
const { say } = require("../../scripts/ops/one-line-per-paper");

describe("another name of the same paper", () => {
  test.each([
    ["FISCAL_COMPLIANCE", [
      "Tax Compliance Certificate (ACF)", "Tax Compliance Certification", "Attestation de Conformité Fiscale (ACF)", "ATTESTATION DE CONFORMITE FISCALE", "ACF", " acf 2026 ",
      "Attestation of Fiscal Compliance (Attestation de conformité fiscale)", "Certificat de conformité fiscale en cours de validité", "Steuerliche Unbedenklichkeitsbescheinigung",
    ]],
    ["POWER_OF_ATTORNEY", ["Procuration", "Power of attorney", "Procuration (Power of Attorney)", "Délégation de Pouvoir", "Client's power of attorney", "Vollmacht"]],
    ["BUSINESS_LICENSE", ["Business Licence / RCCM", "RCCM", "Extrait RCCM de moins de 3 mois", "K-bis", "Registre de commerce", "Trade Register Extract", "Handelsregisterauszug"]],
    ["TAXPAYER_CARD", ["Taxpayer Card (NIU)", "Carte de contribuable", "NIU", "Attestation d'immatriculation (NIU)"]],
    ["BANK_RIB", ["Bank RIB", "RIB", "Relevé d'identité bancaire (RIB)", "Bank details"]],
    ["IDENTIFICATION", ["Identification (ID / Passport)", "Pièce d'identité", "CNI", "National ID card"]],
    ["INSURANCE", ["Insurance Certificate", "Attestation d'assurance", "Certificat d'assurance"]],
    ["CONTRACT", ["Contract / Agreement", "Contrat", "Contrat signé"]],
  ])("%s", (code, names) => expect(names.map((n) => [n, paperOf(n)])).toEqual(names.map((n) => [n, code])));

  test("a name that says something else is another paper", () => {
    const others = [
      "Procuration douane", "Power of attorney for customs", "Tax Compliance Report", "Macfarlane guarantee", "Contrat de transport", "Police d'assurance",
      "Legal Representative's ID", "Passeport", "Business Licence", "Certificat de conformité", "RIB 2", "", null,
    ];
    expect(others.map((n) => [n, paperOf(n)])).toEqual(others.map((n) => [n, null]));
    expect(paperOf("Attestation de non-redevance")).toBe("TAX_CLEARANCE");
    expect(paperOf("Business Licence (Patente)")).toBe("BUSINESS_LICENCE");
    expect(paperOf("Contrat de travail signé")).toBe("EMP_SIGNED_CONTRACT");
  });

  test("every paper Praxis ships is the same one in English and in French", () => {
    const names = Object.entries(DOCUMENT_TYPES);
    expect(names.map(([en]) => [en, paperOf(en)])).toEqual(names.map(([en, fr]) => [en, paperOf(fr)]));
    expect(sayName(DOCUMENT_TYPES, "Tax Compliance Certificate (ACF)", "fr")).toBe("Attestation de conformité fiscale (ACF)");
  });
});

/** The list Praxis ships, as far as these tests need it. */
const line = (code, name, over = {}) => ({
  document_type_id: code.toLowerCase(), code, name, applies_to: "BOTH", is_system: true, is_active: true, is_required: false, required_for_activation: false, filed: {}, asked: 0, ...over,
});
const ACF = line("FISCAL_COMPLIANCE", "Tax Compliance Certificate (ACF)", { applies_to: "CLIENT", is_required: true, required_for_activation: true, exempt_outside_country: "CM" });
const POA = line("POWER_OF_ATTORNEY", "Power of Attorney");
const own = (code, name, over = {}) => line(code, name, { is_system: false, applies_to: "CLIENT", ...over });
const clients = (papers, people = papers) => ({ CLIENT: { papers, people } });

describe("the document list", () => {
  const LIST = [ACF, POA, line("PLEDGE", "Pledge", { applies_to: "SUPPLIER", is_active: false })];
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
    await expect(add({ name: "Tax Compliance Certification" })).rejects.toMatchObject({ code: "SAME_PAPER" });
  });

  test.each(["power of  attorney", "Procuration", "Procuration (Power of Attorney)", "Délégation de pouvoir"])("refuses the power of attorney as %s", async (name) => {
    await expect(add({ name })).rejects.toMatchObject({ code: "SAME_PAPER" });
  });

  test("offers to activate the one that was switched off", async () => {
    await expect(add({ name: "Pledge", applies_to: "BOTH" })).rejects.toThrow(/deactivated\. Activate it instead/);
  });

  test("lets in a paper of somebody else, and one that only resembles", async () => {
    await expect(add({ name: "Tax Compliance Certificate", applies_to: "SUPPLIER" })).resolves.toBeTruthy();
    await expect(add({ name: "Attestation de non-redevance" })).resolves.toBeTruthy();
    await expect(add({ name: "Procuration douane" })).resolves.toBeTruthy();
  });

  test("a list that already holds both can switch one off, and not bring it back beside the other", async () => {
    const two = [...LIST, own("OUR_ACF", "ACF")];
    const flip = (list, code, is_active) => list.map((r) => (r.code === code ? { ...r, is_active } : r));
    const set = (list, is_active) => types.service.update(db(list), { id: "our_acf", patch: { is_active } });
    await expect(set(two, false)).resolves.toBeTruthy();
    const off = flip(two, "OUR_ACF", false);
    await expect(set(off, true)).rejects.toMatchObject({ code: "SAME_PAPER" });
    // The other one switched off instead, this one may come back.
    await expect(set(flip(off, "FISCAL_COMPLIANCE", false), true)).resolves.toBeTruthy();
  });
});

describe("joining the lines a list already has", () => {
  const plan = (lines, pairs) => planJoins(lines, pairs).map((j) => `${j.off.code}>${j.kept.code}`);

  test("the line Praxis ships is kept, whichever has more papers", () => {
    expect(plan([own("OUR_ACF", "Attestation de conformité fiscale", { filed: clients(9) }), ACF, POA, own("PROCURATION", "Procuration")]))
      .toEqual(["OUR_ACF>FISCAL_COMPLIANCE", "PROCURATION>POWER_OF_ATTORNEY"]);
  });

  test("a list with no paper twice has nothing to join", () => {
    expect(plan([ACF, POA, own("POA_CUSTOMS", "Procuration douane"), line("POWER_OF_ATTORNEY_ENT", "Power of Attorney", { applies_to: "ENTITY" })])).toEqual([]);
  });

  test("a line switched off by hand still gives up what was filed under it, once", () => {
    const off = own("OUR_ACF", "ACF", { is_active: false });
    expect(plan([ACF, { ...off, filed: clients(2) }])).toEqual(["OUR_ACF>FISCAL_COMPLIANCE"]);
    expect(plan([ACF, off])).toEqual([]);
    // The company chose its own line and switched ours off: its own is kept.
    expect(plan([{ ...ACF, is_active: false, filed: clients(3) }, own("OUR_ACF", "ACF")])).toEqual(["FISCAL_COMPLIANCE>OUR_ACF"]);
  });

  test("suppliers are not asked for what only clients were asked for", () => {
    const both = own("OUR_ACF", "ACF", { applies_to: "BOTH" });
    const [unused] = planJoins([ACF, both]);
    expect(unused).toMatchObject({ moves: ["CLIENT"], stays: null, takes: {} });
    const [used] = planJoins([ACF, { ...both, filed: { SUPPLIER: { papers: 1, people: 1 } } }]);
    expect(used).toMatchObject({ moves: ["CLIENT"], stays: "SUPPLIER" });
  });

  test("a paper that was required stays required, of the same people only", () => {
    const required = { is_required: true, required_for_activation: true, applies_to_countries: ["CM"] };
    const [same] = planJoins([line("POWER_OF_ATTORNEY", "Power of Attorney", { applies_to: "CLIENT" }), own("PROCURATION", "Procuration", required)]);
    expect(same).toMatchObject({ takes: required, choose: [], waivers: true });
    const [wider] = planJoins([POA, own("PROCURATION", "Procuration", required)]);
    expect(wider).toMatchObject({ takes: {}, choose: ["is_required", "required_for_activation"] });
  });

  test("a waiver of the repeat is not a waiver of the paper", () => {
    expect(planJoins([ACF, own("OUR_ACF", "ACF")])[0].waivers).toBe(false);
  });

  test("the ACF takes its official name when the other line had it", () => {
    const old = { ...ACF, name: "Attestation of Fiscal Compliance (Attestation de conformité fiscale)" };
    expect(planJoins([old, own("OUR_ACF", "Tax Compliance Certificate (ACF)")])[0].takes).toEqual({ name: "Tax Compliance Certificate (ACF)" });
  });

  test("two lines Praxis does not recognise are joined when they are named, and only if they can be", () => {
    const lines = [POA, ACF, own("POUVOIR", "Pouvoir du gérant"), line("ENT", "Bail", { applies_to: "ENTITY" })];
    expect(plan(lines)).toEqual([]);
    expect(plan(lines, [["pouvoir", "power_of_attorney"]])).toEqual(["POUVOIR>POWER_OF_ATTORNEY"]);
    expect(() => plan(lines, [["POUVOIR", "NOPE"]])).toThrow("NOPE is not on this company's document list");
    expect(() => plan(lines, [["ENT", "POWER_OF_ATTORNEY"]])).toThrow("not about the same people");
    expect(() => plan(lines, [["POUVOIR", "POUVOIR"]])).toThrow("into itself");
  });
});

describe("the online form after a join", () => {
  const acf = { kept: ACF, off: own("OUR_ACF", "Attestation de conformité fiscale") };
  const poa = { kept: POA, off: own("PROCURATION", "Procuration") };
  const mine = (off, over = {}) => ({ key: "D_ABCDEFGH", type_id: off.document_type_id, label: { fr: off.name }, ...over });

  test("a paper asked for twice is asked for once: the standard one, required if either was", () => {
    const layout = { fields: { x: 1 }, documents: [{ key: "TAX_COMPLIANCE", required: false }, mine(acf.off)] };
    expect(formAfter(layout, acf)).toEqual({
      fields: { x: 1 }, documents: [{ key: "TAX_COMPLIANCE", required: true }, mine(acf.off, { type_id: ACF.document_type_id, off: true })],
    });
  });

  test("the power of attorney is standard only when somebody else signs, so one asked of everybody goes on", () => {
    const after = formAfter({ documents: [{ key: "POWER_OF_ATTORNEY" }, mine(poa.off)] }, poa);
    expect(after.documents).toEqual([{ key: "POWER_OF_ATTORNEY", off: true }, mine(poa.off, { type_id: POA.document_type_id })]);
  });

  test("a form that asks once is only filed under the line that stays, and one that never named it is not touched", () => {
    expect(formAfter({ documents: [{ key: "TAX_COMPLIANCE", off: true }, mine(acf.off)] }, acf).documents[1]).toEqual(mine(acf.off, { type_id: ACF.document_type_id }));
    expect(formAfter({ documents: [{ key: "TAX_COMPLIANCE" }] }, acf)).toBeNull();
    expect(formAfter({}, acf)).toBeNull();
  });
});

describe("what the run says", () => {
  test("the list, the counts, and who still has to decide; never a person", () => {
    const j = {
      ...planJoins([POA, own("PROCURATION", "Procuration", { is_required: true, filed: clients(3, 2) })])[0],
      sides: { CLIENT: { papers: 3, holders: 2, excused: 1, people: ["a", "b"] } }, forms: [{ asked_twice: true }],
      moved: { client_document: ["1", "2", "3"], client_request: { moved: ["4"], cancelled: ["5", "6"], answered: [] }, compliance_flag: ["7"], document_vault: [] },
    };
    expect(say(j)).toEqual([
      '"Procuration" (PROCURATION) goes into "Power of Attorney" (POWER_OF_ATTORNEY), for clients',
      "  3 papers of 2 clients move",
      "  1 question to clients moves",
      "  2 questions asked twice are cancelled",
      '  1 alert about "Procuration" (PROCURATION) is closed',
      "  an online form asked for it twice, and asks once",
      '  "Procuration" (PROCURATION) is switched off, not deleted',
      '  TO DECIDE: "Procuration" (PROCURATION) was required and "Power of Attorney" (POWER_OF_ATTORNEY) is not. It is about more people, so it is left as it is: the company chooses in Settings',
      '  1 excused from "Procuration" (PROCURATION) is still asked for "Power of Attorney" (POWER_OF_ATTORNEY), as today',
    ]);
  });
});
