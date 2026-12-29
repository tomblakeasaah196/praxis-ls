"use strict";

/** How we know the client has the goods (BIL-10): what each answer needs, and what it is worth. */

const { deliveryProof } = require("@praxis/shared");
const rules = require("../../src/modules/operations/delivery_note/delivery_note.rules");
const mail = require("../../src/modules/operations/_shared/paper-mail");
const registry = require("../../src/services/documents/templates/registry");
const kit = require("../../src/services/documents/templates/kit");

const DOC = "11111111-1111-4111-8111-111111111111";

describe("what a confirmation needs", () => {
  const { missing } = deliveryProof;
  test.each([
    ["nothing said", {}, ["proof"]],
    ["a signed copy with no copy", { proof: "SIGNED_COPY" }, ["signature_vault_id"]],
    ["a message with neither the message nor the reason", { proof: "CLIENT_MESSAGE" }, ["message_vault_id", "reason"]],
    ["a message with no reason", { proof: "CLIENT_MESSAGE", message_vault_id: DOC }, ["reason"]],
    ["no proof and a blank reason", { proof: "NONE", reason: "  " }, ["reason"]],
    ["the signed copy", { proof: "SIGNED_COPY", signature_vault_id: DOC }, []],
    ["a copy with no word on how", { signature_vault_id: DOC }, []],
    ["a message and why", { proof: "CLIENT_MESSAGE", message_vault_id: DOC, reason: "They wrote" }, []],
    ["why there is none", { proof: "NONE", reason: "The driver has it" }, []],
  ])("%s", (_name, body, fields) => {
    expect(Object.keys(missing(body))).toEqual(fields);
  });

  test("the server refuses it field by field", () => {
    expect(() => rules.assertProven({ proof: "CLIENT_MESSAGE" })).toThrow(expect.objectContaining({
      code: "DELIVERY_PROOF_MISSING", status: 422, details: { message_vault_id: expect.any(Array), reason: expect.any(Array) },
    }));
  });
});

describe("what stands behind a note", () => {
  const { proofOf, notSigned, proves } = deliveryProof;
  const note = (more) => ({ status: "DELIVERED", ...more });
  test.each([
    ["on its way", { status: "ISSUED", signature_request_id: DOC }, null, false, false],
    ["signed on paper", note({ proof_kind: "SIGNED_COPY", signature_vault_id: DOC }), "SIGNED", false, true],
    ["signed online", note({ signature_request_id: DOC }), "SIGNED", false, true],
    ["their message", note({ proof_kind: "CLIENT_MESSAGE", proof_vault_id: DOC }), "MESSAGE", true, true],
    ["a message whose file is gone", note({ proof_kind: "CLIENT_MESSAGE" }), "NONE", true, false],
    ["our word alone", note({ proof_kind: "NONE" }), "NONE", true, false],
    ["a signature after our word", note({ proof_kind: "NONE", signature_vault_id: DOC }), "SIGNED", false, true],
    ["confirmed before this was asked", note({}), null, false, false],
  ])("%s", (_name, row, proof, unsigned, enough) => {
    expect(proofOf(row)).toBe(proof);
    expect(notSigned(proof)).toBe(unsigned);
    expect(proves(proof)).toBe(enough);
  });
});

describe("what the papers and the email say", () => {
  const build = (type, data, language = "en") => registry.get(type).build(data, kit.mergeCfg({}, { language }), { legal_name: "Example Transit" }, null);
  const sample = registry.get("DELIVERY_NOTE").sampleData;

  test("a note nobody signed says so, with who has the goods, and never as a signature", () => {
    const said = build("DELIVERY_NOTE", { ...sample, proof: "MESSAGE" });
    expect(said).toMatch(/Delivered, not signed/);
    expect(said).toMatch(/Confirmed by a message from the client/);
    expect(said.split("Jean Mballa")).toHaveLength(2);
    expect(build("DELIVERY_NOTE", { ...sample, proof: "NONE" }, "fr")).toMatch(/Livré, non signé/);
    expect(build("DELIVERY_NOTE", { ...sample, proof: "SIGNED" })).toBe(build("DELIVERY_NOTE", sample));
  });

  test("the summary counts only the signed ones as signed", () => {
    const summary = registry.get("DELIVERY_SUMMARY").sampleData;
    const [first, ...rest] = summary.notes;
    const said = build("DELIVERY_SUMMARY", { ...summary, notes: [{ ...first, proof: "NONE" }, ...rest] });
    expect(said).toMatch(/\(not signed\)/);
    expect(said).toContain(`${rest.length} / ${summary.notes.length}`);
  });

  test("the client is still asked to sign it, and no longer once they have", () => {
    const words = (proof, online) => mail.covering({ docType: "DELIVERY_NOTE", data: { ...sample, proof }, language: "en", sign: online ? { url: "https://x.test/s" } : null }).lead.join(" ");
    expect(mail.awaitsSignature("DELIVERY_NOTE", "DELIVERED", "NONE")).toBe(true);
    expect(words("NONE", true)).toMatch(/not signed yet.*sign it online/);
    expect(words("MESSAGE", false)).toMatch(/sign and stamp it/);
    expect(mail.awaitsSignature("DELIVERY_NOTE", "DELIVERED", "SIGNED")).toBe(false);
    expect(words("SIGNED", false)).toMatch(/for your records/);
  });
});
