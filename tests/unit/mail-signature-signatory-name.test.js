/**
 * An email signature prints the employee's SIGNATORY NAME when HR typed one,
 * and the full name otherwise (owner, 10 Dec 2026).
 *
 * The staff record holds the full civil name ("ESSAMA EFALA Joel Raphael");
 * the signatory name is the one a person signs with ("Joel EFALA"). Sealed
 * PDFs, purchase orders and cash requests already preferred it. The email
 * signature read only the full name, so the same person signed a PDF as
 * "Joel EFALA" and an email as "ESSAMA EFALA JOEL RAPHAEL".
 *
 * And the card drew the name `text-transform:uppercase`, which flattened the
 * casing HR chose. A person's name now prints as typed, surname in capitals,
 * the rule seals follow; a mailbox label keeps its capitals.
 */
"use strict";

const resolve = require("../../src/modules/mail/signature/signature.resolve");
const card = require("../../src/modules/mail/signature/signature.card");
const html = require("../../src/modules/mail/signature/signature.html");
const repo = require("../../src/modules/mail/signature/signature.repo");
const brandLogo = require("../../src/services/brand-logo.service");
const service = require("../../src/modules/mail/signature/signature.service");

const entity = { legal_name: "Smart Logistics SARL", logo_url: "https://cdn.example.com/logo.png" };
const template = { layout: { kind: "classic" }, copy_en: {}, copy_fr: {} };

const PERSON = {
  user_id: "u1",
  user_full_name: "joel",
  employee_id: "emp-1",
  employee_full_name: "ESSAMA EFALA Joel Raphael",
  signatory_name: "Joel EFALA",
  job_title: "Operations Officer",
  department: "Operations",
  entity_id: "e1",
};

describe("resolve: the name prints as typed, surname in capitals", () => {
  const model = (fullName) => resolve.resolve({ employee: { full_name: fullName }, entity, template }, "en");

  test("a name typed with its surname in capitals is unchanged", () => {
    expect(model("Joel EFALA").person.full_name).toBe("Joel EFALA");
    expect(model("ESSAMA EFALA Joel Raphael").person.full_name).toBe("ESSAMA EFALA Joel Raphael");
  });

  test("a name typed without capitals gets the seal's rule: last word is the surname", () => {
    expect(model("joel efala").person.full_name).toBe("Joel EFALA");
  });

  test("the card draws a person's name without forcing capitals", () => {
    const body = card.body(model("Joel EFALA"), {});
    expect(body).toContain('<div class="person-name">Joel EFALA</div>');
    expect(card.css({}, { motto: "x" }, "")).not.toMatch(/\.person-name\{[^}]*uppercase/);
  });

  test("a mailbox label in the name slot keeps its capitals", () => {
    const m = resolve.resolve({ entity, template, team: { label: "General Enquiries" } }, "en");
    expect(card.body(m, {})).toContain('<div class="person-name is-label">General Enquiries</div>');
  });
});

describe("the send path prefers the signatory name", () => {
  let person;
  function client() {
    return { query: jest.fn(async () => ({ rows: [] })) };
  }

  beforeEach(() => {
    person = { ...PERSON };
    jest.spyOn(repo, "loadPerson").mockImplementation(async () => person);
    jest.spyOn(repo, "getProfile").mockResolvedValue({ is_enabled: true });
    jest.spyOn(repo, "loadEntity").mockResolvedValue({ ...entity, entity_id: "e1" });
    jest.spyOn(repo, "loadBranding").mockResolvedValue({});
    jest.spyOn(repo, "getCached").mockResolvedValue(null);
    jest.spyOn(repo, "putCached").mockResolvedValue({});
    jest.spyOn(repo, "defaultTemplate").mockResolvedValue({ ...template, signature_template_id: "tpl" });
    jest.spyOn(repo, "getTemplate").mockResolvedValue(null);
    jest.spyOn(brandLogo, "entityLogo").mockResolvedValue(null);
  });
  afterEach(() => jest.restoreAllMocks());

  test("a signatory name is the name on the signature", async () => {
    const r = await service.resolveFor(client(), { userId: "u1", language: "en" });
    expect(r.model.person.full_name).toBe("Joel EFALA");
    expect(r.text).toContain("Joel EFALA");
    expect(r.html).not.toContain("ESSAMA");
  });

  test("no signatory name: the full name", async () => {
    person.signatory_name = null;
    const r = await service.resolveFor(client(), { userId: "u1", language: "en" });
    expect(r.model.person.full_name).toBe("ESSAMA EFALA Joel Raphael");
  });

  test("a blank signatory name counts as none", async () => {
    person.signatory_name = "   ";
    const r = await service.resolveFor(client(), { userId: "u1", language: "en" });
    expect(r.model.person.full_name).toBe("ESSAMA EFALA Joel Raphael");
  });

  test("no employee name either: the login name", async () => {
    person = { ...PERSON, signatory_name: null, employee_full_name: null };
    const r = await service.resolveFor(client(), { userId: "u1", language: "en" });
    expect(r.model.person.full_name).toBe("Joel");
  });

  test("Your Details shows the name the card prints", async () => {
    const own = await service.getOwnProfile(client(), "u1");
    expect(own.person.signature_name).toBe("Joel EFALA");
    expect(own.person.employee_full_name).toBe("ESSAMA EFALA Joel Raphael");
  });

  test("Your Details formats the name as the card does", async () => {
    person = { ...PERSON, signatory_name: null, employee_full_name: "Brice Mbarga" };
    const own = await service.getOwnProfile(client(), "u1");
    expect(own.person.signature_name).toBe("Brice MBARGA");
  });
});

describe("a shared mailbox's Sent by line uses the signatory name", () => {
  const shared = { kind: "SHARED", label_en: "General Enquiries" };

  test("TEAM_AND_ME signs with the signatory name", () => {
    expect(service.teamOf(shared, { language: "en", signAs: "TEAM_AND_ME", person: PERSON }).signed_by)
      .toBe("Joel EFALA");
  });

  test("without one, the full name", () => {
    const p = { ...PERSON, signatory_name: "" };
    expect(service.teamOf(shared, { language: "en", signAs: "TEAM_AND_ME", person: p }).signed_by)
      .toBe("ESSAMA EFALA Joel Raphael");
  });
});

describe("the staff list in Batch", () => {
  test("names each person by their signatory name and searches every spelling", async () => {
    const query = jest.fn(async () => ({ rows: [] }));
    await repo.listSignatureStaff({ query }, { search: "essama" });
    const sql = query.mock.calls[0][0];
    expect(sql).toMatch(/COALESCE\(NULLIF\(btrim\(e\.signatory_name\), ''\), e\.full_name, u\.full_name\) AS full_name/);
    expect(sql).toMatch(/e\.signatory_name ILIKE/);
    expect(sql).toMatch(/COALESCE\(e\.full_name, u\.full_name\) ILIKE/);
  });

  test("loadPerson reads the signatory name", async () => {
    const query = jest.fn(async () => ({ rows: [] }));
    await repo.loadPerson({ query }, "u1");
    expect(query.mock.calls[0][0]).toMatch(/e\.signatory_name/);
  });
});

test("the email table prints the name as the card does", () => {
  const m = resolve.resolve({ employee: { full_name: "Joel EFALA", job_title: "Ops" }, entity, template }, "en");
  expect(html.render(m)).toContain("Joel EFALA");
});
