/**
 * The signature on a DOCUMENT's email: the sender over the company on the
 * document (E2E-26), and a signature that fits the mail it is in (E2E-47).
 *
 * From 17/12 to 22/12/2026 every quotation left unsigned. The document render
 * was stored with both a person and a key, `signature_render` refuses a row
 * with both, and the failure was swallowed. The refusal is played here.
 */
"use strict";

const repo = require("../../src/modules/mail/signature/signature.repo");
const brandLogo = require("../../src/services/brand-logo.service");
const service = require("../../src/modules/mail/signature/signature.service");
const htmlMod = require("../../src/modules/mail/signature/signature.html");
const { systemMailHtml } = require("../../src/services/mail-layout");

const PERSON = {
  user_id: "u1", user_full_name: "awa", employee_full_name: "Awa Ndiaye",
  job_title: "Sales Manager", department: "Sales", entity_id: "own-company",
};
const template = { layout: { kind: "classic", show_logo: true }, copy_en: {}, copy_fr: {}, signature_template_id: "tpl" };
const companies = { "own-company": "Acme Germany GmbH", "doc-company": "Acme Cameroon SARL" };

/** `signature_render`, with the one rule that matters: a person OR a key, never both. */
function table() {
  const rows = [];
  const same = (r, q) => (r.user_id || r.identity_key) === (q.userId || q.identityKey) && r.language === q.language;
  jest.spyOn(repo, "getCached").mockImplementation(async (_c, q) => rows.find((r) => same(r, q)) || null);
  jest.spyOn(repo, "putCached").mockImplementation(async (_c, row) => {
    if (Boolean(row.user_id) === Boolean(row.identity_key)) {
      throw Object.assign(new Error("violates check constraint ck_signature_render_subject"), { code: "23514" });
    }
    rows.push(row);
    return row;
  });
  return rows;
}

const client = { query: async () => ({ rows: [] }) };
const onDocument = (over = {}) => service.resolveFor(client, {
  userId: "u1", language: "en", identity: { document: true, entity_id: "doc-company", purpose: "DOCUMENTS" }, ...over,
});

let stored;
beforeEach(() => {
  jest.spyOn(repo, "loadPerson").mockResolvedValue(PERSON);
  jest.spyOn(repo, "getProfile").mockResolvedValue({ is_enabled: true });
  jest.spyOn(repo, "loadEntity").mockImplementation(async (_c, id) => ({ entity_id: id, legal_name: companies[id] || "Oldest Company" }));
  jest.spyOn(repo, "loadBranding").mockResolvedValue({});
  jest.spyOn(repo, "defaultTemplate").mockResolvedValue(template);
  jest.spyOn(brandLogo, "entityLogo").mockResolvedValue(null);
  stored = table();
});
afterEach(() => jest.restoreAllMocks());

describe("a document's email", () => {
  test("is signed by its sender over the company on the document", async () => {
    const r = await onDocument();
    expect(r.text).toContain("Awa NDIAYE");
    expect(r.text).toContain("Acme Cameroon SARL");
    expect(r.text).not.toContain("Acme Germany GmbH");
  });

  test("keeps its render under a key that names the person and the company, never under both", async () => {
    await onDocument();
    expect(stored).toEqual([expect.objectContaining({ user_id: null, identity_key: repo.documentKey("doc-company", "u1") })]);
    // Asked again, the same render answers.
    expect((await onDocument()).cached).toBe(true);
    // A colleague's quotation of the same company is another render, not this one's.
    await onDocument({ userId: "u2" });
    expect(stored.map((r) => r.identity_key)).toEqual([repo.documentKey("doc-company", "u1"), repo.documentKey("doc-company", "u2")]);
  });

  test("leaves the sender's everyday signature alone", async () => {
    const own = await service.resolveFor(client, { userId: "u1", language: "en" });
    await onDocument();
    expect(own.text).toContain("Acme Germany GmbH");
    expect(stored[0]).toMatchObject({ user_id: "u1", identity_key: null });
    expect((await service.resolveFor(client, { userId: "u1", language: "en" })).cached).toBe(true);
  });

  test("a person who changes their signature loses every render of theirs, documents included", async () => {
    const query = jest.fn(async () => ({ rows: [], rowCount: 2 }));
    await repo.deleteCachedForUser({ query }, "u1");
    const [sql, params] = query.mock.calls[0];
    expect(sql).toMatch(/user_id = \$1 OR identity_key LIKE 'document:%:' \|\| \$1::text/);
    expect(params).toEqual(["u1"]);
    expect(repo.documentKey("doc-company", "u1")).toMatch(/^document:.*:u1$/);
  });
});

describe("a signature inside a system mail", () => {
  const card = `<table role="presentation" width="650" style="width:100%;max-width:650px"><tr><td><img src="https://a.test/s.png" width="650" style="width:100%;max-width:650px"></td><td width="96"><img width="96" src="https://a.test/l.png"></td></tr></table>`;
  const mail = systemMailHtml({ brand: "Acme", heading: "Quotation", lead: ["Hello,"] });

  test("never stretches the message: Outlook's width is the column's, smaller parts keep theirs", () => {
    const out = htmlMod.appendToHtml(mail, card);
    expect(out).not.toContain('width="650"');
    expect(out.match(/width="592"/g)).toHaveLength(2);
    expect(out.match(/width="96"/g)).toHaveLength(2);
  });

  test("in a person's own mail it keeps its full width", () => {
    expect(htmlMod.appendToHtml("<html><body><p>Hello</p></body></html>", card)).toContain('width="650"');
  });

  test.each(["card", "classic", "compact"])("the %s layout shrinks to a phone", (kind) => {
    const model = { kind, width: 650, person: { person_line: "Awa NDIAYE", job_title: "Sales Manager" }, contact: {}, company: { legal_name: "Acme Cameroon SARL" }, palette: {}, card_png_url: kind === "card" ? "https://a.test/s.png" : null, layout: {} };
    const out = htmlMod.render(model);
    expect(out).not.toMatch(/style="[^"]*(?<!max-)width:6\d\dpx/);
    expect(out).toMatch(/<table[^>]*style="width:100%;max-width:\d+px/);
  });
});
