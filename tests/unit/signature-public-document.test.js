"use strict";
/**
 * What the person who signs from a link gets (People & HR review, 22/12/2026).
 *
 *   PEO-01  the full document opens, also for a request sent without one
 *   PEO-12  "you have signed" and the signature are written together
 */

const mockPrint = jest.fn();
jest.mock("../../src/services/pdf-cache", () => ({ ...jest.requireActual("../../src/services/pdf-cache"), renderCached: (...args) => mockPrint(...args) }));

const service = require("../../src/modules/vault/signature_public/signature_public.service");
const repo = require("../../src/modules/vault/signature_request/signature_request.repo");
const requests = require("../../src/modules/vault/signature_request/signature_request.service");
const sigRepo = require("../../src/modules/vault/document_signature/document_signature.repo");
const templateSvc = require("../../src/modules/documents/template/template.service");
const tokens = require("../../src/services/signatures/tokens");
const presets = require("../../src/services/signatures/presets");
const canonical = require("../../src/services/signatures/canonical");
const otp = require("../../src/services/signatures/otp");

/** A connection that records its statements. SAVEPOINT is refused outside BEGIN, as Postgres does. */
function connection() {
  const sql = [];
  let open = false;
  return {
    sql,
    query: async (text) => {
      const t = String(text);
      sql.push(t);
      if (t === "BEGIN") open = true;
      if (t === "COMMIT" || t === "ROLLBACK") open = false;
      if (/^SAVEPOINT/.test(t) && !open) throw Object.assign(new Error("no transaction"), { code: "25P01" });
      return { rows: [] };
    },
  };
}

const REQUEST = { request_id: "r1", entity_ref: "employment_contract:c1", doc_type: "EMPLOYMENT_CONTRACT", status: "SENT", content_hash: "h", document_vault_id: null, allowed_presets: ["DRAWN"] };

/** The code this person was emailed, typed a moment ago. */
const CODE = "123456";
const typed = () => ({ otp_id: "o1", code_hash: otp.hashCode(CODE), attempts: 0, verified_at: new Date(), entity_ref: REQUEST.entity_ref, content_hash: REQUEST.content_hash });

afterEach(() => jest.restoreAllMocks());

describe("reading the full document", () => {
  let made;
  let kept;
  beforeEach(() => {
    made = jest.spyOn(templateSvc, "generate").mockResolvedValue({ doc_id: "v1" });
    kept = jest.spyOn(repo, "updateRequest").mockResolvedValue({});
    jest.spyOn(requests, "assertUnamended").mockResolvedValue({});
    jest.spyOn(repo, "getRequest").mockResolvedValue(REQUEST);
  });

  it("opens the file the request was sent with", async () => {
    await expect(service.documentFor(connection(), { request: { ...REQUEST, document_vault_id: "v0" } })).resolves.toBe("v0");
    expect(made).not.toHaveBeenCalled();
  });

  it("makes it once for a request sent without one, and keeps it on the request", async () => {
    await expect(service.documentFor(connection(), { request: REQUEST, origin: "https://x.example" })).resolves.toBe("v1");
    expect(made).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ docType: "EMPLOYMENT_CONTRACT", recordId: "c1", env: "live" }));
    expect(kept).toHaveBeenCalledWith(expect.anything(), "r1", { document_vault_id: "v1" });
  });

  it("uses the one another tab has just made", async () => {
    repo.getRequest.mockResolvedValue({ ...REQUEST, document_vault_id: "v9" });
    await expect(service.documentFor(connection(), { request: REQUEST })).resolves.toBe("v9");
    expect(made).not.toHaveBeenCalled();
  });

  it("never makes a newer version under an older request, nor one for a closed request", async () => {
    requests.assertUnamended.mockRejectedValue(Object.assign(new Error("changed"), { code: "DOCUMENT_AMENDED" }));
    await expect(service.documentFor(connection(), { request: REQUEST })).rejects.toMatchObject({ code: "DOCUMENT_AMENDED" });
    await expect(service.documentFor(connection(), { request: { ...REQUEST, status: "VOIDED" } })).resolves.toBeNull();
    expect(made).not.toHaveBeenCalled();
  });
});

describe("signing", () => {
  const party = { party_id: "p1", request_id: "r1", status: "VIEWED", full_name: "Ama Example", email: "ama@example.test", allowed_presets: ["DRAWN"] };

  beforeEach(() => {
    jest.spyOn(tokens, "signTokenCandidates").mockReturnValue(["x"]);
    jest.spyOn(repo, "getPartyByTokenHmac").mockResolvedValue(party);
    jest.spyOn(repo, "getRequest").mockResolvedValue({ ...REQUEST, document_vault_id: "v1" });
    jest.spyOn(requests, "assertUnamended").mockResolvedValue({});
    jest.spyOn(canonical, "build").mockReturnValue({ payload: {}, hash: "h", version: 2 });
    jest.spyOn(presets, "resolveMenu").mockResolvedValue([]);
    jest.spyOn(presets, "assertAllowed").mockReturnValue({ preset_code: "DRAWN", visual_mark: "DRAWN", assurance_level: "AES_OTP" });
    jest.spyOn(repo, "latestOtp").mockResolvedValue(typed());
    jest.spyOn(sigRepo, "listByRef").mockResolvedValue([]);
    jest.spyOn(repo, "settleParty").mockResolvedValue({ ...party, status: "SIGNED" });
  });

  it("saves neither the mark nor the signature when one of them fails", async () => {
    jest.spyOn(sigRepo, "insert").mockRejectedValue(new Error("the database went away"));
    const advanced = jest.spyOn(requests, "advance");
    const c = connection();
    await expect(service.complete(c, { token: "t".repeat(40), code: CODE, presetCode: "DRAWN", markImageB64: "data:image/png;base64,AAAA" })).rejects.toThrow("went away");
    expect(repo.settleParty).toHaveBeenCalled();
    expect(c.sql.indexOf("BEGIN")).toBeGreaterThanOrEqual(0);
    expect(c.sql[c.sql.length - 1]).toBe("ROLLBACK");
    expect(advanced).not.toHaveBeenCalled();
  });
});

/** DEL-05: what the client notes as they sign reaches the delivery note. */
describe("comments written while signing", () => {
  const party = { party_id: "p1", request_id: "r1", status: "VIEWED", full_name: "Ama Example", allowed_presets: ["STAMP"] };
  const sign = (doc_type) => {
    const request = { ...REQUEST, doc_type, document_vault_id: "v1" };
    jest.spyOn(tokens, "signTokenCandidates").mockReturnValue(["x"]);
    jest.spyOn(repo, "getPartyByTokenHmac").mockResolvedValue(party);
    jest.spyOn(repo, "getRequest").mockResolvedValue(request);
    jest.spyOn(requests, "assertUnamended").mockResolvedValue({});
    jest.spyOn(canonical, "build").mockReturnValue({ payload: {}, hash: "h", version: 2 });
    jest.spyOn(presets, "resolveMenu").mockResolvedValue([]);
    jest.spyOn(presets, "assertAllowed").mockReturnValue({ preset_code: "STAMP", visual_mark: "STAMP", assurance_level: "AES_OTP" });
    jest.spyOn(repo, "latestOtp").mockResolvedValue(typed());
    jest.spyOn(sigRepo, "listByRef").mockResolvedValue([]);
    // Where this test stops reading: the words are saved with the mark, before this.
    jest.spyOn(sigRepo, "insert").mockRejectedValue(new Error("far enough"));
    const settled = jest.spyOn(repo, "settleParty").mockResolvedValue(party);
    return { settled, done: service.complete(connection(), { token: "t".repeat(40), code: CODE, presetCode: "STAMP", comments: "One carton torn" }) };
  };

  it("are saved with the signature", async () => {
    const { settled, done } = sign("DELIVERY_NOTE");
    await expect(done).rejects.toThrow("far enough");
    expect(settled).toHaveBeenCalledWith(expect.anything(), "p1", "SIGNED", { signer_note: "One carton torn" });
  });

  it("are refused, not lost, on a paper with nowhere to print them", async () => {
    const { settled, done } = sign("TRANSIT_ORDER");
    await expect(done).rejects.toMatchObject({ code: "COMMENTS_NOT_KEPT" });
    expect(settled).not.toHaveBeenCalled();
  });

  it("several signers' comments each carry a name", async () => {
    const db = (rows) => ({ query: async () => ({ rows }) });
    await expect(repo.signerNotes(db([]), "r1")).resolves.toBeNull();
    await expect(repo.signerNotes(db([{ full_name: "Ama", signer_note: "Torn" }]), "r1")).resolves.toBe("Torn");
    await expect(repo.signerNotes(db([{ full_name: "Ama", signer_note: "Torn" }, { full_name: "Kofi", signer_note: "Late" }]), "r1")).resolves.toBe("Ama: Torn\nKofi: Late");
  });
});

/**
 * SIG-04 and SIG-06 (year-end review, 26/12/2026): the page the link opens
 * says where the paper stands, and offers only the ways to sign that work.
 */
describe("what the signing page is given", () => {
  const TOKEN = "t".repeat(32);
  const PARTY = { party_id: "p1", request_id: "r1", status: "VIEWED", full_name: "Ama Example", email: "ama@example.test", language: "en", allowed_presets: null };
  const card = (preset_code) => ({ preset_code, label: preset_code });
  const MENU = { cards: [card("STAMP"), card("DRAWN")], blocked: [{ preset_code: "PRINT_SIGN", reason: "FEATURE_OFF" }], default: "STAMP" };

  const read = (party = {}, request = {}, extra = {}) => {
    jest.spyOn(tokens, "signTokenCandidates").mockReturnValue(["h"]);
    jest.spyOn(repo, "getPartyByTokenHmac").mockResolvedValue({ ...PARTY, ...party });
    jest.spyOn(repo, "getRequest").mockResolvedValue({ ...REQUEST, allowed_presets: ["STAMP", "DRAWN", "PRINT_SIGN"], ...request });
    jest.spyOn(repo, "latestOtp").mockResolvedValue(null);
    jest.spyOn(require("../../src/modules/vault/signature_request/signature_request.mail"), "aboutDocument").mockResolvedValue({ company: "Example Co", number: "TRO-1", language: "en" });
    jest.spyOn(require("../../src/modules/vault/document_signature/document_signature.service"), "loadDoc").mockRejectedValue(new Error("not read here"));
    jest.spyOn(presets, "resolveMenu").mockResolvedValue(MENU);
    jest.spyOn(presets, "reasons").mockResolvedValue([]);
    return service.resolve(connection(), { token: TOKEN, ...extra });
  };

  it("offers the ways that work, and does not name the others", async () => {
    const out = await read();
    // `blocked` is there and empty: a page a browser kept from before counts it.
    expect(out.menu).toEqual({ cards: [card("STAMP"), card("DRAWN")], default: "STAMP", blocked: [] });
    expect(JSON.stringify(out)).not.toMatch(/PRINT_SIGN|FEATURE_OFF/);
    expect(out).toMatchObject({ state: "OPEN", signed: null, test_environment: false, request: { doc_number: "TRO-1" } });
  });

  it("starts on a way the sender allowed, also when the company's usual one is not", async () => {
    const out = await read({ allowed_presets: ["DRAWN"] });
    expect(out.menu).toEqual({ cards: [card("DRAWN")], default: "DRAWN", blocked: [] });
  });

  it("says who signed, when, and the code to check it, to somebody who opens the link again", async () => {
    const mine = { signature_request_id: "r1", signer_email: PARTY.email, signer_name: "Ama Example", signer_role: "Buyer", signed_at: "2026-12-26T09:00:00Z", verify_code: "A4B7K92MXQ1P", revoked_at: null };
    jest.spyOn(sigRepo, "listByRef").mockResolvedValue([{ ...mine, signer_email: "other@example.test", signer_name: "Other" }, mine]);
    const out = await read({ status: "SIGNED" }, { status: "COMPLETED" });
    expect(out.state).toBe("SIGNED");
    expect(out.signed).toEqual({ name: "Ama Example", role: "Buyer", signed_at: mine.signed_at, verify_code: tokens.formatCode(mine.verify_code) });
    expect(out.menu.cards).toEqual([]);
  });

  it.each([
    [{ status: "DECLINED" }, { status: "DECLINED" }, "DECLINED"],
    [{}, { status: "AMENDED" }, "AMENDED"],
    [{}, { status: "VOIDED" }, "CLOSED"],
    [{}, { status: "EXPIRED" }, "CLOSED"],
    [{}, { status: "PARTIALLY_SIGNED" }, "OPEN"],
  ])("%j on %j reads %s", async (party, request, state) => {
    expect((await read(party, request)).state).toBe(state);
  });

  it("says when the paper is a test", async () => {
    expect((await read({}, {}, { env: "sandbox" })).test_environment).toBe(true);
  });
});

/**
 * TO-2 (review of 26/12/2026): "Signed. Thank you", and the PDF under it had an
 * empty box. The link gave the file made for reading before the signature.
 */
describe("what somebody who has signed downloads", () => {
  const sigService = require("../../src/modules/vault/document_signature/document_signature.service");
  const controller = require("../../src/modules/vault/signature_public/signature_public.controller");
  const vault = require("../../src/modules/vault/document_vault/document_vault.service");
  const SIGNED = { party_id: "p1", request_id: "r1", status: "SIGNED", language: "fr" };
  let drawn;

  beforeEach(() => {
    jest.spyOn(sigService, "loadDoc").mockResolvedValue({ number: "X" });
    jest.spyOn(canonical, "hash").mockReturnValue("h");
    drawn = jest.spyOn(templateSvc, "documentSheet").mockResolvedValue({ html: "<p>with both signatures</p>", filename: "order.pdf" });
  });

  it.each(["TRANSIT_ORDER", "DELIVERY_NOTE", "EMPLOYMENT_CONTRACT", "QUOTATION"])("is the %s with the signatures on it, whoever else is still to sign", async (doc_type) => {
    const request = { ...REQUEST, doc_type, entity_ref: "paper:c1", status: "PARTIALLY_SIGNED", document_vault_id: "v0" };
    await expect(service.signedSheet(connection(), { request, party: SIGNED, env: "sandbox" })).resolves.toEqual({ html: "<p>with both signatures</p>", pdf: null, filename: "order.pdf" });
    expect(drawn).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ docType: doc_type, recordId: "c1", language: "fr", env: "sandbox" }));
  });

  it("is the signed file itself, once there is one", async () => {
    drawn.mockResolvedValue({ html: null, pdf: Buffer.from("signed"), filename: "order.pdf" });
    const out = await service.signedSheet(connection(), { request: REQUEST, party: SIGNED });
    expect(out.pdf.toString()).toBe("signed");
  });

  it("stays the file they were sent before they sign, and when the paper changed since", async () => {
    await expect(service.signedSheet(connection(), { request: REQUEST, party: { ...SIGNED, status: "VIEWED" } })).resolves.toBeNull();
    canonical.hash.mockReturnValue("another");
    await expect(service.signedSheet(connection(), { request: REQUEST, party: SIGNED })).resolves.toBeNull();
    sigService.loadDoc.mockRejectedValue(new Error("gone"));
    await expect(service.signedSheet(connection(), { request: REQUEST, party: SIGNED })).resolves.toBeNull();
    expect(drawn).not.toHaveBeenCalled();
  });

  it("the link prints it, and does not open the file made before they signed", async () => {
    jest.spyOn(tokens, "signTokenCandidates").mockReturnValue(["x"]);
    jest.spyOn(repo, "getPartyByTokenHmac").mockResolvedValue(SIGNED);
    jest.spyOn(repo, "getRequest").mockResolvedValue({ ...REQUEST, status: "COMPLETED", document_vault_id: "v0" });
    const old = jest.spyOn(vault, "fetchBytes").mockResolvedValue({ buffer: Buffer.from("before signing") });
    mockPrint.mockResolvedValue(Buffer.from("signed page"));
    const res = { set: jest.fn().mockReturnThis(), type: jest.fn().mockReturnThis(), on: jest.fn(), off: jest.fn(), send: jest.fn() };
    const req = { validatedParams: { token: "t".repeat(40) }, validatedQuery: {}, tenant: { slug: "x" }, tenantDbIn: (_env, fn) => fn(connection()) };
    await new Promise((done, failed) => { res.send.mockImplementation(done); controller.document(req, res, failed); });
    expect(res.send.mock.calls[0][0].toString()).toBe("signed page");
    expect(old).not.toHaveBeenCalled();
  });
});

describe("the copy to print", () => {
  const wet = require("../../src/modules/vault/signature_wet/signature_wet.repo");
  const party = { party_id: "p1", language: "fr" };

  it("is there only for somebody who chose paper, and is never filed", async () => {
    const sheet = jest.spyOn(templateSvc, "drawSheet").mockResolvedValue({ html: "<p>x</p>", filename: "x.pdf" });
    const filed = jest.spyOn(templateSvc, "generate").mockResolvedValue({});
    jest.spyOn(requests, "assertUnamended").mockResolvedValue({});
    jest.spyOn(wet, "openJobForParty").mockResolvedValueOnce(null).mockResolvedValueOnce({ print_job_id: "j1" });
    await expect(service.printCopy(connection(), { request: REQUEST, party })).resolves.toBeNull();
    expect(sheet).not.toHaveBeenCalled();
    await expect(service.printCopy(connection(), { request: REQUEST, party, env: "sandbox" })).resolves.toMatchObject({ filename: "x.pdf" });
    expect(sheet).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ docType: "EMPLOYMENT_CONTRACT", recordId: "c1", language: "fr", env: "sandbox" }));
    expect(filed).not.toHaveBeenCalled();
  });
});
