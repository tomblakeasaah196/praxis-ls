"use strict";

/**
 * My Signature (14800). What this pins:
 *
 *   1. The login password is a signing proof, ranked BELOW the passkey and the
 *      emailed code, and only when it was verified from a signed-in request:
 *      a bare `{ password: {...} }` in a body (an AI payload) is refused.
 *   2. Repeated wrong passwords pause signing for that person.
 *   3. A change to a signature or stamp needs a FRESH proof bound to the
 *      person's own mark: never the 5-minute window, never someone else's.
 *   4. Applying: no signature on file, no name stamp, a required seal the
 *      signer does not hold, each refused plainly before anything is written;
 *      the seal is chosen by the document's company.
 *   5. "That Wasn't Me" is the signer's alone.
 */

jest.mock("../../src/config/logger", () => ({ logger: { warn: jest.fn(), error: jest.fn(), info: jest.fn(), debug: jest.fn() } }));
jest.mock("argon2", () => ({ verify: jest.fn(), hash: jest.fn(async () => "hash"), argon2id: 2 }));
jest.mock("../../src/shared/events/emit", () => ({
  audit: jest.fn(async () => {}), emitEvent: jest.fn(async () => {}), resolveActorId: jest.fn(),
}));
jest.mock("../../src/shared/config/settings", () => ({ getSetting: jest.fn(async () => ({})) }));

const argon2 = require("argon2");
const { getSetting } = require("../../src/shared/config/settings");
const signingProof = require("../../src/modules/vault/document_signature/signing-proof.service");
const sigService = require("../../src/modules/vault/document_signature/document_signature.service");
const sigRepo = require("../../src/modules/vault/document_signature/document_signature.repo");

/** A fake identity client: answers by the first words of the SQL. */
function identityClient({ paused = null, user = { password_hash: "h", status: "ACTIVE" }, failures = 1 } = {}) {
  const calls = [];
  return {
    calls,
    query: jest.fn(async (sql, params) => {
      calls.push([sql, params]);
      if (/SELECT paused_until/.test(sql)) return { rows: paused ? [{ paused_until: paused }] : [] };
      if (/SELECT password_hash/.test(sql)) return { rows: user ? [user] : [] };
      if (/INSERT INTO signing_password_guard/.test(sql)) return { rows: [{ failures }] };
      return { rows: [] };
    }),
  };
}

const requestWith = (proof, client, user = { user_id: "u-1", session_id: "s-1" }) => ({
  body: { proof },
  user,
  identityDb: (fn) => fn(client),
});

const MARK_REF = signingProof.markRef("u-1");
const MARK = signingProof.MARK_DOC_TYPE;

describe("the password as a signing proof", () => {
  beforeEach(() => argon2.verify.mockReset());

  test("the right password from a signed-in request settles as AES_PASSWORD and opens a window", async () => {
    argon2.verify.mockResolvedValue(true);
    const c = identityClient();
    const proof = await signingProof.fromRequest(requestWith({ password: "secret" }, c));
    const r = await signingProof.settle({}, { actor: { user_id: "u-1" }, docType: "COSTING", entityRef: "costing:c-1", doc: { number: "C" }, proof });
    expect(r.assurance).toBe("AES_PASSWORD");
    expect(r.opensWindow).toMatchObject({ userId: "u-1", sessionId: "s-1", method: "PASSWORD" });
  });

  test("a multipart request's proof arrives as a JSON string and is read", async () => {
    argon2.verify.mockResolvedValue(true);
    const proof = await signingProof.fromRequest(requestWith(JSON.stringify({ password: "secret" }), identityClient()));
    expect(proof.password).toMatchObject({ method: "PASSWORD", user_id: "u-1" });
  });

  test("a password binding that did not come from a request is refused", async () => {
    const forged = { password: { method: "PASSWORD", user_id: "u-1", verified_at: new Date().toISOString() } };
    await expect(signingProof.settle({}, { actor: { user_id: "u-1" }, docType: "COSTING", entityRef: "costing:c-1", doc: { number: "C" }, proof: forged }))
      .rejects.toMatchObject({ code: "SIGNING_PROOF_INVALID" });
  });

  test("a wrong password is refused with 403 and counted", async () => {
    argon2.verify.mockResolvedValue(false);
    const c = identityClient({ failures: 2 });
    await expect(signingProof.fromRequest(requestWith({ password: "nope" }, c)))
      .rejects.toMatchObject({ code: "SIGNING_PASSWORD_INVALID", status: 403 });
    expect(c.calls.some(([sql]) => /INSERT INTO signing_password_guard/.test(sql))).toBe(true);
  });

  test("the fifth wrong password pauses signing", async () => {
    argon2.verify.mockResolvedValue(false);
    const c = identityClient({ failures: signingProof.PASSWORD_MAX_FAILS });
    await expect(signingProof.fromRequest(requestWith({ password: "nope" }, c)))
      .rejects.toMatchObject({ code: "SIGNING_PAUSED", status: 423 });
    expect(c.calls.some(([sql]) => /SET paused_until/.test(sql))).toBe(true);
  });

  test("while paused, every way of signing is refused, a passkey included", async () => {
    const c = identityClient({ paused: new Date(Date.now() + 10 * 60000).toISOString() });
    await expect(signingProof.fromRequest(requestWith({ otp_code: "123456" }, c)))
      .rejects.toMatchObject({ code: "SIGNING_PAUSED", status: 423 });
  });

  test("the password ranks below the emailed code and the passkey", () => {
    const rank = sigService.ASSURANCE_RANK;
    expect(rank.AES_PASSWORD).toBeLessThan(rank.AES_OTP);
    expect(rank.AES_PASSWORD).toBeLessThan(rank.AES_PASSKEY);
    expect(rank.AES_PASSWORD).toBeGreaterThan(rank.SES);
    expect(rank.AES_PASSWORD_WINDOW).toBe(rank.AES_PASSWORD);
  });

  test("the verification page says it in words, in both languages", () => {
    expect(sigService.methodWords("AES_PASSWORD", "en")).toBe("Verified by password");
    expect(sigService.methodWords("AES_PASSWORD", "fr")).toBe("Vérifié par mot de passe");
  });
});

describe("changing a mark needs a fresh proof of your own", () => {
  test("the signing window is never accepted for a mark change", async () => {
    await expect(signingProof.settle({}, { actor: { user_id: "u-1" }, docType: MARK, entityRef: MARK_REF, proof: { window: true } }))
      .rejects.toMatchObject({ code: "SIGNING_PROOF_REQUIRED", status: 428 });
  });

  test("a proof for somebody else's mark is refused", async () => {
    await expect(signingProof.settle({}, { actor: { user_id: "u-2" }, docType: MARK, entityRef: MARK_REF, proof: { otp_code: "1" } }))
      .rejects.toMatchObject({ code: "SIGNING_PROOF_INVALID", status: 403 });
  });

  test("a verified password proves the change and opens no window", async () => {
    argon2.verify.mockResolvedValue(true);
    const proof = await signingProof.fromRequest(requestWith({ password: "secret" }, identityClient()));
    const r = await signingProof.settle({}, { actor: { user_id: "u-1" }, docType: MARK, entityRef: MARK_REF, proof });
    expect(r).toMatchObject({ assurance: "AES_PASSWORD", opensWindow: null });
  });
});

describe("resolveMarks: what a signature prints", () => {
  const card = { visual_mark: "DRAWN" };
  const marks = {
    user_id: "u-1",
    signature: { image: "data:image/png;base64,SIG" },
    name_stamp: { image: "data:image/png;base64,STAMP" },
    seals: [{ entity_id: "e-1", image: "data:image/png;base64,SEAL1" }, { entity_id: "e-2", image: "data:image/png;base64,SEAL2" }],
  };
  const base = { docType: "COSTING", entityRef: "costing:c-1", liveDoc: { entity_id: "e-2" }, card, marks };

  beforeEach(() => getSetting.mockResolvedValue({}));

  test("Apply My Signature prints the person's own signature, not anything in the body", async () => {
    const r = await sigService.resolveMarks({}, { ...base, applyMySignature: true, markImageB64: "data:image/png;base64,BODY" });
    expect(r.markImage).toBe("data:image/png;base64,SIG");
    expect(r.nameStamp).toBeNull();
    expect(r.sealImage).toBeNull();
  });

  test("no signature on file is refused with the way to fix it", async () => {
    await expect(sigService.resolveMarks({}, { ...base, marks: { ...marks, signature: null }, applyMySignature: true }))
      .rejects.toMatchObject({ code: "NO_SIGNATURE_ON_FILE", status: 422 });
  });

  test("the name stamp is added when ticked, and refused when there is none", async () => {
    const r = await sigService.resolveMarks({}, { ...base, applyMySignature: true, addNameStamp: true });
    expect(r.nameStamp).toBe("data:image/png;base64,STAMP");
    await expect(sigService.resolveMarks({}, { ...base, marks: { ...marks, name_stamp: null }, applyMySignature: true, addNameStamp: true }))
      .rejects.toMatchObject({ code: "NO_NAME_STAMP" });
  });

  test("the seal is the DOCUMENT's company's, not just any seal the person holds", async () => {
    const r = await sigService.resolveMarks({}, { ...base, applyMySignature: true, addCompanySeal: true });
    expect(r).toMatchObject({ sealImage: "data:image/png;base64,SEAL2", sealEntityId: "e-2" });
  });

  test("a type that requires the seal gets it unticked, and a signer without it is told why", async () => {
    getSetting.mockResolvedValue({ COSTING: { require_seal: true } });
    const r = await sigService.resolveMarks({}, { ...base, applyMySignature: true });
    expect(r.sealEntityId).toBe("e-2");
    await expect(sigService.resolveMarks({}, { ...base, marks: { ...marks, seals: [] }, applyMySignature: true }))
      .rejects.toMatchObject({ code: "COMPANY_SEAL_REQUIRED", status: 422 });
  });

  test("the RECEIVING party is never asked for the seal a type requires (an employee acknowledging a payslip)", async () => {
    getSetting.mockResolvedValue({ COSTING: { require_seal: true } });
    const r = await sigService.resolveMarks({}, { ...base, marks: { ...marks, seals: [] }, applyMySignature: true, receipt: true });
    expect(r).toMatchObject({ markImage: "data:image/png;base64,SIG", sealImage: null });
  });

  test("stamp defaults: require_seal implies the seal tick", async () => {
    getSetting.mockResolvedValue({ PAYSLIP: { require_seal: true, name_stamp: true } });
    await expect(sigService.stampDefaults({}, "PAYSLIP")).resolves.toEqual({ require_seal: true, name_stamp: true, company_seal: true });
    await expect(sigService.stampDefaults({}, "INVOICE")).resolves.toEqual({ require_seal: false, name_stamp: false, company_seal: false });
  });

  test("an unknown key in the defaults is not read off the prototype", async () => {
    getSetting.mockResolvedValue({});
    await expect(sigService.stampDefaults({}, "constructor")).resolves.toEqual({ require_seal: false, name_stamp: false, company_seal: false });
  });
});

describe("That Wasn't Me", () => {
  afterEach(() => jest.restoreAllMocks());

  test("only the signer can disown a signature", async () => {
    jest.spyOn(sigRepo, "getById").mockResolvedValue({ signature_id: "s", signer_user_id: "u-2", disowned_at: null });
    await expect(sigService.disown({}, { id: "s", actor: { user_id: "u-1" } }))
      .rejects.toMatchObject({ code: "NOT_FOUND", status: 404 });
  });

  test("it revokes at once, with the reason the verification page shows, and the signed file is no longer the paper's", async () => {
    const paper = require("../../src/modules/vault/document_signature/signed_paper.repo");
    const file = jest.spyOn(paper, "fileOf").mockResolvedValue({ doc_id: "d-1", sealed_at: "then" });
    const retire = jest.spyOn(paper, "retire").mockResolvedValue(undefined);
    jest.spyOn(paper, "unname").mockResolvedValue(undefined);
    jest.spyOn(sigRepo, "getById").mockResolvedValue({ signature_id: "s", signer_user_id: "u-1", disowned_at: null, revoked_at: null });
    const disown = jest.spyOn(sigRepo, "disown").mockResolvedValue({
      signature_id: "s", entity_ref: "costing:c-1", doc_type: "COSTING", revoked_at: "now", disowned_at: "now",
    });
    const row = await sigService.disown({}, { id: "s", actor: { user_id: "u-1" } });
    expect(row.disowned_at).toBe("now");
    expect(disown.mock.calls[0][1]).toMatchObject({ id: "s", actorUserId: "u-1", reason: sigService.DISOWN_REASON });
    expect(sigService.disownWords("fr")).toMatch(/signataire/);
    expect(file.mock.calls[0][1]).toBe("costing:c-1");
    expect(retire.mock.calls.map((c) => c[1])).toEqual(["d-1"]);
  });

  test("twice is refused", async () => {
    jest.spyOn(sigRepo, "getById").mockResolvedValue({ signature_id: "s", signer_user_id: "u-1", disowned_at: "then" });
    await expect(sigService.disown({}, { id: "s", actor: { user_id: "u-1" } }))
      .rejects.toMatchObject({ code: "ALREADY_DISOWNED", status: 409 });
  });
});
