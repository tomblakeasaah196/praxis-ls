"use strict";

/**
 * B-08 / B-09 (CEO demo, 3 Dec 2026): the salary advance agreement.
 *
 *   B-09  It opened in French for an English-speaking employee. The owner's
 *         decision: on screen in the employee's own language; a download in
 *         English, French, or both side by side; the signed record keeps the
 *         language that was signed, so a later download defaults to it and
 *         says so; and the two texts must say the same thing, the employee's
 *         written authorisation under article 75 of the Labour Code.
 *   B-08  "Read the Full Agreement" took several clicks. Reading it on screen
 *         now renders HTML (no headless browser), so there is an HTML route.
 *
 * Pinned here: what the template prints in each language and in both; which
 * printing is the signed master kept in the vault and which is a copy kept
 * nowhere (a translation must never replace the signed evidence); that the
 * signature records its language; and the query the routes accept.
 */

jest.mock("../../src/modules/hr/payroll/advance_request.repo");
jest.mock("../../src/modules/documents/template/template.service", () => ({
  generate: jest.fn(),
  preview: jest.fn(),
}));
jest.mock("../../src/modules/vault/document_vault/document_vault.service", () => ({
  capture: jest.fn(async () => ({ doc_id: "vault-1" })),
  getByRef: jest.fn(async () => ({ doc_id: "vault-1" })),
  fetchBytes: jest.fn(async () => ({ buffer: Buffer.from("%PDF-signed") })),
}));
jest.mock("../../src/shared/events/emit", () => ({
  emitEvent: jest.fn(), audit: jest.fn(), resolveActorId: jest.fn(async (_c, id) => id || null),
}));
jest.mock("../../src/shared/db/tx", () => ({ atomically: jest.fn(async (_c, fn) => fn()) }));
jest.mock("../../src/modules/vault/document_signature/signing-proof.service", () => ({
  settle: jest.fn(async () => ({ assurance: "AES_PASSKEY" })),
}));
jest.mock("../../src/modules/vault/document_signature/document_signature.service", () => ({
  signInternal: jest.fn(async () => ({ signature_id: "sig-1" })),
  supersedeAll: jest.fn(async () => []),
}));
jest.mock("../../src/modules/notification/notification.service", () => ({ notifyMany: jest.fn(async () => 1) }));
jest.mock("../../src/modules/notification/notification.repo", () => ({
  recipientsWithPermission: jest.fn(async () => []),
}));

const repo = require("../../src/modules/hr/payroll/advance_request.repo");
const templates = require("../../src/modules/documents/template/template.service");
const vault = require("../../src/modules/vault/document_vault/document_vault.service");
const service = require("../../src/modules/hr/payroll/advance_request.service");
const document = require("../../src/modules/hr/payroll/advance_request.document");
const registry = require("../../src/services/documents/templates/registry");
const tpl = require("../../src/services/documents/templates/salary-advance-agreement");
const summary = require("../../src/services/signatures/summary");
const validator = require("../../src/modules/hr/payroll/payroll.validator");

const employee = { user_id: "u-emp", employee_id: "emp-1" };
const row = (over = {}) => ({
  salary_advance_request_id: "req-1",
  doc_number: "AVS-2026-0007",
  employee_id: "emp-1",
  entity_id: "ent-1",
  employee_name: "Jean Mballa",
  staff_no: "SLAS-137",
  employer_name: "Sandbox Logistics SARL",
  requested_on: "2026-12-03",
  currency: "XAF",
  amount: "100000.00",
  instalments: 3,
  instalment_amount: "33334.00",
  first_period_code: "2099-01",
  status: "AWAITING_SIGNATURE",
  signed_at: null,
  signed_language: null,
  ...over,
});
const signed = (lang = "en") => row({ status: "REQUESTED", signed_at: "2026-12-03T10:00:00Z", signed_language: lang });
const client = { query: jest.fn(async () => ({ rows: [] })) };

beforeEach(() => {
  jest.clearAllMocks();
  repo.get.mockResolvedValue(row());
  repo.transition.mockResolvedValue("req-1");
  templates.generate.mockImplementation(async (_c, opts) => (opts.store === false
    ? { buffer: Buffer.from(`%PDF-copy-${opts.language}`), language: opts.language || "fr" }
    : { doc_id: "vault-1" }));
  templates.preview.mockImplementation(async (_c, opts) => ({ html: "<html>agreement</html>", language: opts.language || "fr" }));
});

/* ── The two texts (B-09 point 4) ─────────────────────────────────────── */

describe("the French and English agreements say the same thing", () => {
  const data = (over = {}) => ({ ...document.fromRow(row(), null), ...over });
  const cfg = (language) => ({ language, show: {} });
  const plain = (html) => html.replace(/<[^>]+>/g, "");

  it("is an agreement in both titles, not an acknowledgement in one of them", () => {
    expect(tpl.title).toEqual({ fr: "Accord d'avance sur salaire", en: "Salary Advance Agreement" });
    const html = tpl.build(data(), cfg("fr"), {}, null);
    expect(html).not.toMatch(/reconnaissance/i);
  });

  it("has the same clauses, clause for clause, with the same figures", () => {
    for (const instalments of [1, 3]) {
      const d = data({ instalments, last_instalment_amount: instalments === 1 ? 100000 : 33332 });
      const fr = tpl.clauses(d, "fr", cfg("fr")).map(plain);
      const en = tpl.clauses(d, "en", cfg("en")).map(plain);
      expect(fr).toHaveLength(4);
      expect(en).toHaveLength(4);
      // 1. who asked whom for how much
      for (const s of [fr[0], en[0]]) {
        expect(s).toContain("Jean Mballa");
        expect(s).toContain("SLAS-137");
        expect(s).toContain("Sandbox Logistics SARL");
      }
      // 2. the authorisation to deduct, and the schedule
      expect(fr[1]).toMatch(/j'autorise mon employeur à la retenir/);
      expect(en[1]).toMatch(/I authorise my employer to deduct it/);
      if (instalments === 1) {
        expect(fr[1]).toMatch(/en une seule retenue/);
        expect(en[1]).toMatch(/in a single deduction/);
      } else {
        expect(fr[1]).toMatch(/3 mensualités/);
        expect(en[1]).toMatch(/3 monthly instalments/);
        expect(fr[1]).toMatch(/janvier 2099/);
        expect(en[1]).toMatch(/January 2099/);
        expect(fr[1]).toMatch(/mars 2099/);
        expect(en[1]).toMatch(/March 2099/);
      }
      // 3. it is the written authorisation, voluntary, an assignment under art. 75
      expect(fr[2]).toMatch(/autorisation écrite/);
      expect(en[2]).toMatch(/written authorisation/);
      expect(fr[2]).toMatch(/volontairement, à titre de cession de salaire/);
      expect(en[2]).toMatch(/voluntarily, as an assignment of salary/);
      expect(fr[2]).toMatch(/article 75 du Code du travail \(loi n° 92\/007 du 14 août 1992\)/);
      expect(en[2]).toMatch(/article 75 of the Labour Code \(Law No\. 92\/007 of 14 August 1992\)/);
      expect(fr[2]).toMatch(/94\/197\/PM/);
      expect(en[2]).toMatch(/94\/197\/PM/);
      // 4. declined or withdrawn, THIS AGREEMENT has no effect (not "the request")
      expect(fr[3]).toMatch(/le présent accord est sans effet/);
      expect(en[3]).toMatch(/this agreement has no effect/);
    }
  });

  it("puts the same title on the verification page", () => {
    const payload = { number: "AVS-1", employee: "Jean", amount: 1, instalments: 1, instalment_amount: 1 };
    expect(summary.summarise("SALARY_ADVANCE_AGREEMENT", payload, "fr").title).toBe("Accord d'avance sur salaire");
    expect(summary.summarise("SALARY_ADVANCE_AGREEMENT", payload, "en").title).toBe("Salary Advance Agreement");
  });
});

/* ── What each printing looks like (B-09 points 2 and 3) ──────────────── */

describe("the printings", () => {
  const cfg = (language) => ({ language, show: {} });
  const plain = (html) => html.replace(/<[^>]+>/g, " ");

  it("prints one language only, with no slashed pairs, in the employee's language", () => {
    const html = plain(registry.get("SALARY_ADVANCE_AGREEMENT").build(document.fromRow(row(), null), cfg("en"), {}, null));
    expect(html).toContain("I, the undersigned");
    expect(html).not.toContain("Je soussigné");
    expect(html).not.toContain("Translation");
  });

  it("marks a copy in the language the employee did not sign as a translation", () => {
    const d = document.fromRow(signed("en"), null);
    const fr = plain(tpl.build(d, cfg("fr"), {}, null));
    expect(fr).toContain("Traduction : le salarié a signé la version anglaise.");
    const en = plain(tpl.build(d, cfg("en"), {}, null));
    expect(en).not.toContain("Translation");
  });

  it("never prints both languages side by side (LNG-01)", () => {
    const d = document.fromRow(signed("en"), null);
    expect(d).not.toHaveProperty("bilingual");
    const text = plain(tpl.build({ ...d, bilingual: true }, cfg("en"), {}, null));
    expect(text).toContain("I, the undersigned");
    expect(text).not.toContain("Je soussigné");
    expect(text).not.toContain("Accord d'avance sur salaire");
  });

  it("renders a signed agreement in its signed language when nobody asks for another", () => {
    const d = document.fromRow(signed("en"), "fr");
    // The contract says French; the employee signed in English. English wins.
    expect(d.reader_language).toBe("en");
    expect(d.signed_language).toBe("en");
  });
});

/* ── The signed master and the copies (B-09 point 3) ──────────────────── */

describe("downloading (agreementPdf)", () => {
  it("defaults to the signed language and serves the vaulted master", async () => {
    repo.get.mockResolvedValue(signed("en"));
    const out = await service.agreementPdf(client, { id: "req-1", actor: employee, own: true });
    expect(templates.generate).toHaveBeenCalledWith(client, expect.objectContaining({ language: "en" }));
    expect(templates.generate.mock.calls[0][1].store).toBeUndefined();
    expect(vault.fetchBytes).toHaveBeenCalledWith(client, "vault-1");
    expect(out).toMatchObject({ language: "en", signed_language: "en", buffer: Buffer.from("%PDF-signed") });
  });

  it("renders a translation as a copy that never replaces the signed master", async () => {
    repo.get.mockResolvedValue(signed("en"));
    const out = await service.agreementPdf(client, { id: "req-1", actor: employee, own: true, language: "fr" });
    expect(templates.generate).toHaveBeenCalledWith(client, expect.objectContaining({ language: "fr", store: false }));
    expect(vault.fetchBytes).not.toHaveBeenCalled();
    expect(out).toMatchObject({ language: "fr", signed_language: "en" });
  });

  it("answers a request for 'both' with the signed master in the signed language (LNG-01)", async () => {
    repo.get.mockResolvedValue(signed("fr"));
    const out = await service.agreementPdf(client, { id: "req-1", actor: employee, own: true, language: "both" });
    expect(templates.generate).toHaveBeenCalledWith(client, expect.objectContaining({ language: "fr" }));
    expect(templates.generate.mock.calls[0][1].variant).toBeUndefined();
    expect(out.language).toBe("fr");
  });

  it("keeps nothing for an agreement nobody has signed yet", async () => {
    await service.agreementPdf(client, { id: "req-1", actor: employee, own: true, language: "en" });
    expect(templates.generate).toHaveBeenCalledWith(client, expect.objectContaining({ language: "en", store: false }));
  });

  it("passes the host and environment through, so a TEST seal verifies against TEST", async () => {
    repo.get.mockResolvedValue(signed("en"));
    await service.agreementPdf(client, { id: "req-1", actor: employee, own: true, origin: "https://acme.example", env: "sandbox" });
    expect(templates.generate).toHaveBeenCalledWith(client, expect.objectContaining({ origin: "https://acme.example", env: "sandbox" }));
  });

  it("is still the employee's own", async () => {
    const err = await service.agreementPdf(client, { id: "req-1", actor: { user_id: "u-2", employee_id: "emp-2" }, own: true }).catch((e) => e);
    expect(err.code).toBe("NOT_FOUND");
  });
});

describe("reading it on screen (agreementView)", () => {
  it("renders HTML in the language asked for, without the PDF renderer", async () => {
    const out = await service.agreementView(client, { id: "req-1", actor: employee, own: true, language: "en" });
    expect(templates.preview).toHaveBeenCalledWith(client, expect.objectContaining({
      docType: "SALARY_ADVANCE_AGREEMENT", recordId: "req-1", language: "en",
    }));
    expect(templates.preview.mock.calls[0][1].variant).toBeUndefined();
    expect(templates.generate).not.toHaveBeenCalled();
    expect(out).toEqual({ html: "<html>agreement</html>", language: "en", signed_language: null });
  });

  it("never asks for both columns: 'both' reads as the signed language (LNG-01)", async () => {
    repo.get.mockResolvedValue(signed("en"));
    const out = await service.agreementView(client, { id: "req-1", actor: employee, own: true, language: "both" });
    expect(templates.preview).toHaveBeenCalledWith(client, expect.objectContaining({ language: "en" }));
    expect(templates.preview.mock.calls[0][1].variant).toBeUndefined();
    expect(out.signed_language).toBe("en");
  });
});

/* ── The signature records its language ───────────────────────────────── */

describe("signing records the language signed", () => {
  const marks = { signature: { image: "data:image/png;base64,SIG" } };

  it("stores the language the employee read", async () => {
    await service.signMine(client, { id: "req-1", marks, proof: { otp_code: "1" }, language: "en", actor: employee });
    expect(repo.transition).toHaveBeenCalledWith(client, "req-1", expect.objectContaining({
      patch: expect.objectContaining({ status: "REQUESTED", signed_language: "en" }),
    }));
  });

  it("falls back to the contract's language for a client that sends none", async () => {
    const c = { query: jest.fn(async (sql) => (/FROM hr_contract/.test(sql) ? { rows: [{ language: "fr" }] } : { rows: [] })) };
    await service.signMine(c, { id: "req-1", marks, proof: { otp_code: "1" }, actor: employee });
    expect(repo.transition).toHaveBeenCalledWith(c, "req-1", expect.objectContaining({
      patch: expect.objectContaining({ signed_language: "fr" }),
    }));
  });
});

/* ── One language for the company's staff papers (LAN-01) ──────────────── */

describe("a company that writes its staff papers in English only", () => {
  const paperLanguage = require("../../src/services/documents/paper-language");
  const english = { query: jest.fn(async (sql) => ({ rows: /paper_language/.test(sql) ? [{ family: "STAFF", languages: ["en"] }] : [] })) };
  /** What the renderer would be allowed while it prints. */
  let allowed;
  beforeEach(() => {
    allowed = null;
    const see = (out) => async (c) => { allowed = await paperLanguage.allowed(c, "SALARY_ADVANCE_AGREEMENT"); return out; };
    templates.generate.mockImplementation(see({ doc_id: "vault-1", buffer: Buffer.from("%PDF") }));
    templates.preview.mockImplementation(see({ html: "", language: "fr" }));
  });

  it("signs a new agreement in English, whatever the employee's screen is in", async () => {
    await service.signMine(english, { id: "req-1", marks: { signature: { image: "data:image/png;base64,SIG" } }, proof: { otp_code: "1" }, language: "fr", actor: employee });
    expect(repo.transition).toHaveBeenCalledWith(english, "req-1", expect.objectContaining({ patch: expect.objectContaining({ signed_language: "en" }) }));
  });

  it("never prints one signed in French again in English over the signed copy", async () => {
    repo.get.mockResolvedValue(signed("fr"));
    const out = await service.agreementPdf(english, { id: "req-1", actor: employee, own: true, language: "en" });
    expect(allowed).toEqual(["fr"]);
    expect(out).toMatchObject({ language: "fr", signed_language: "fr" });
    await service.agreementView(english, { id: "req-1", actor: employee, own: true, language: "en" });
    expect(allowed).toEqual(["fr"]);
  });

  it("prints one nobody has signed in English", async () => {
    await service.agreementPdf(english, { id: "req-1", actor: employee, own: true, language: "fr" });
    expect(allowed).toEqual(["en"]);
  });
});

/* ── The routes' validation ───────────────────────────────────────────── */

describe("what the routes accept", () => {
  it("takes en, fr or both, and nothing else, for the printing", () => {
    const q = validator.schemas.agreementQuery;
    expect(q.safeParse({ lang: "both" }).success).toBe(true);
    expect(q.safeParse({}).success).toBe(true);
    expect(q.safeParse({ lang: "de" }).success).toBe(false);
  });

  it("takes the signed language with the signature, en or fr only", () => {
    const s = validator.schemas.advanceRequestSign;
    expect(s.safeParse({ proof: { otp_code: "123456" }, language: "en" }).success).toBe(true);
    expect(s.safeParse({ proof: { otp_code: "123456" }, language: "both" }).success).toBe(false);
  });

  it("puts the parsed query where the controller reads it", () => {
    const req = { query: { lang: "fr" } };
    const next = jest.fn();
    validator.agreementQuery(req, {}, next);
    expect(req.validatedQuery).toEqual({ lang: "fr" });
    expect(next).toHaveBeenCalledWith();
    const bad = { query: { lang: "xx" } };
    validator.agreementQuery(bad, {}, next);
    expect(next.mock.calls[1][0].code).toBe("VALIDATION_ERROR");
  });
});
