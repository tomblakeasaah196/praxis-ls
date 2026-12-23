/**
 * WHO IS ASKING, in every signing email, and in which language.
 *
 * Seen on 22/12/2026: a new hire was sent " has asked you to sign a document
 * (Employment Contract)" with nothing before "has", because the sender was the
 * request's tenant meta (which often carries no name) and only a quotation
 * knew its own company. The button was a fixed navy, and an English contract
 * opened a French page.
 */
"use strict";

const mockBrand = jest.fn();
jest.mock("../../src/services/mail-brand", () => ({
  PRODUCT: { name: "Praxis LS", primary: null, onPrimary: null, logo: null },
  mailBrand: (...a) => mockBrand(...a),
}));
jest.mock("../../src/services/email.service", () => ({ send: jest.fn() }));

const mail = require("../../src/modules/vault/signature_request/signature_request.mail");

const party = { full_name: "Test Signer", email: "signer@example.test" };
const request = { doc_type: "EMPLOYMENT_CONTRACT", doc_type_label: "Employment Contract", message: null, expires_at: null };
const contract = { number: "CTR-1", entity_id: "e1", company: "Test Company SARL", language: "EN" };
const db = (row) => ({ query: jest.fn().mockResolvedValue({ rows: row ? [row] : [] }) });

beforeEach(() => mockBrand.mockResolvedValue({ name: "Workspace Name", primary: "#0a7d55", onPrimary: "#ffffff", logo: null }));

test("the company is the one on the contract, with its number and language", async () => {
  const from = await mail.senderOf(db(contract), "employment_contract:c1");
  expect(from).toMatchObject({ company: "Test Company SARL", number: "CTR-1", entityId: "e1", language: "en" });
});

test("no company on the record: the workspace's own name, never an empty space", async () => {
  expect((await mail.senderOf(db(null), "employment_contract:c1")).company).toBe("Workspace Name");
  expect((await mail.senderOf(db(null), "unknown_thing:c1", "From The Request")).company).toBe("From The Request");
  mockBrand.mockResolvedValue({ name: "Praxis LS", primary: null, onPrimary: null, logo: null });
  expect((await mail.senderOf(db(null), "unknown_thing:c1")).company).toBe("");
});

test.each(["en", "fr"])("link and reminder read as whole sentences with and without a name (%s)", (language) => {
  for (const build of [mail.signingLinkEmail, mail.reminderEmail]) {
    const named = build({ party, request, url: "https://x.test/s", tenantName: "Test Company SARL", language, nudge: 1 });
    expect(named.text).toMatch(/(?:Requested by|Demandé par\s?): Test Company SARL/);
    const bare = build({ party, request, url: "https://x.test/s", tenantName: "", language, nudge: 1 });
    expect(bare.text).not.toMatch(/\n (has|is|vous|attend)/);
    expect(bare.text).not.toContain("undefined");
  }
});

test("the button wears the company's colour, under the name of the company on the document", () => {
  const brand = { name: "Workspace", primary: "#0a7d55", onPrimary: "#fefefe", logo: null };
  const { html } = mail.signingLinkEmail({ party, request, url: "https://x.test/s", tenantName: "Test Company SARL", language: "en", brand });
  expect(html).toMatch(/bgcolor="#0a7d55"[\s\S]*href="https:\/\/x\.test\/s"[^>]*color:#fefefe/);
  expect(html).toContain("Test Company SARL");
  expect(html).not.toContain("Workspace");
  // No brand on file: the frame's own button, still one that opens the document.
  expect(mail.signingLinkEmail({ party, request, url: "https://x.test/s", tenantName: "T", language: "en" }).html).toContain('href="https://x.test/s"');
});

test("the code email says who it is for, the code, and what to do when it was not expected", () => {
  const code = mail.otpEmail({ party, request, code: "123456", tenantName: "", language: "en", docNumber: "QUO-2026-0184", company: "Test Company SARL" });
  expect(code.text).toMatch(new RegExp(`Hello ${party.full_name},[\\s\\S]*QUO-2026-0184[\\s\\S]*123456[\\s\\S]*If you were not expecting this`));
  expect(code.html).toContain(">123456<");
});

test("the list counts who has signed, as one request on its own does", async () => {
  const repo = require("../../src/modules/vault/signature_request/signature_request.repo");
  const query = jest.fn().mockResolvedValue({ rows: [] });
  await repo.listRequests({ query }, { entityRef: "employment_contract:c1" });
  const sql = query.mock.calls[0][0].replace(/\s+/g, " ");
  expect(sql).toMatch(/count\(\*\)::int FROM signature_party p WHERE p\.request_id = signature_request\.request_id AND p\.status = 'SIGNED'\) AS signed_count/);
  expect(sql).toMatch(/WHERE p\.request_id = signature_request\.request_id\) AS party_count/);
});
