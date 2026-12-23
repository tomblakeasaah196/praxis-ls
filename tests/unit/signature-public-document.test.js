"use strict";
/**
 * What the person who signs from a link gets (People & HR review, 22/12/2026).
 *
 *   PEO-01  the full document opens, also for a request sent without one
 *   PEO-12  "you have signed" and the signature are written together
 */

const service = require("../../src/modules/vault/signature_public/signature_public.service");
const repo = require("../../src/modules/vault/signature_request/signature_request.repo");
const requests = require("../../src/modules/vault/signature_request/signature_request.service");
const sigRepo = require("../../src/modules/vault/document_signature/document_signature.repo");
const templateSvc = require("../../src/modules/documents/template/template.service");
const tokens = require("../../src/services/signatures/tokens");
const presets = require("../../src/services/signatures/presets");
const canonical = require("../../src/services/signatures/canonical");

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
    jest.spyOn(repo, "latestOtp").mockResolvedValue({ otp_id: "o1", verified_at: "2026-12-22", entity_ref: REQUEST.entity_ref, content_hash: "h" });
    jest.spyOn(sigRepo, "listByRef").mockResolvedValue([]);
    jest.spyOn(repo, "settleParty").mockResolvedValue({ ...party, status: "SIGNED" });
  });

  it("saves neither the mark nor the signature when one of them fails", async () => {
    jest.spyOn(sigRepo, "insert").mockRejectedValue(new Error("the database went away"));
    const advanced = jest.spyOn(requests, "advance");
    const c = connection();
    await expect(service.complete(c, { token: "t".repeat(40), presetCode: "DRAWN", markImageB64: "data:image/png;base64,AAAA" })).rejects.toThrow("went away");
    expect(repo.settleParty).toHaveBeenCalled();
    expect(c.sql.indexOf("BEGIN")).toBeGreaterThanOrEqual(0);
    expect(c.sql[c.sql.length - 1]).toBe("ROLLBACK");
    expect(advanced).not.toHaveBeenCalled();
  });
});
