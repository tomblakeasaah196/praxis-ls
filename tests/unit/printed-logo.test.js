"use strict";
/**
 * LAN-05: one rule for which logo prints. The company's own logo, else the main
 * one from Appearance, else its name. The papers, the letterhead studio, the
 * company's page and the email signature all answer from it.
 */
let mockEntity;
jest.mock("../../src/modules/master/corporate_entity/corporate_entity.repo", () => ({
  WRITABLE: ["logo_light_ref", "logo_dark_ref"], LETTERHEAD_WRITABLE: [],
  get: async () => mockEntity,
  collections: async () => ({ people: [], contacts: [], addresses: [], registrations: [], establishments: [] }),
  documentsAndTax: async () => ({ documents: [], tax_registrations: [], letterhead: null }),
  treasuryAccounts: async () => [],
  letterheadLines: async () => [],
  children: async () => [],
  ancestors: async () => [],
  usage: async () => ({}),
  taxObligations: async () => [],
}));

const { printedLogo: rule, entityCommon } = require("@praxis/shared");
const brandLogo = require("../../src/services/brand-logo.service");
const templates = require("../../src/modules/documents/template/template.service");
const entityService = require("../../src/modules/master/corporate_entity/corporate_entity.service");
const dossierService = require("../../src/modules/master/entity-360.service");

const OWN = "https://cdn.example/own.png";
const MAIN = "https://cdn.example/main.png";
const DARK = "https://cdn.example/dark.png";

/** A connection that knows Appearance's logo and the one company row. */
const db = (main, entity = mockEntity) => ({
  query: async (sql, params = []) => {
    if (/live\.setting/.test(sql)) return { rows: main && params[0] === "logo_url" ? [{ value: main }] : [] };
    if (/FROM corporate_entity\b/.test(sql)) return { rows: [{ ...entity }] };
    return { rows: [] };
  },
});

beforeEach(() => {
  mockEntity = { entity_id: "e1", legal_name: "Acme Transit", default_language: "en", logo_light_ref: null };
});

describe("the rule", () => {
  test.each([
    ["its own logo first", { logo_light_ref: OWN }, MAIN, { source: "own", logo: OWN }],
    ["the main logo when it has none", { logo_light_ref: null }, MAIN, { source: "main", logo: MAIN }],
    ["an empty text is no logo", { logo_light_ref: "" }, MAIN, { source: "main", logo: MAIN }],
    ["the dark one is never printed", { logo_dark_ref: DARK }, MAIN, { source: "main", logo: MAIN }],
    ["its name when there is neither", {}, null, { source: "none", logo: null }],
    ["no company at all", null, MAIN, { source: "main", logo: MAIN }],
  ])("%s", (_name, entity, main, expected) => {
    expect(rule.printedLogo(entity, main)).toEqual(expected);
  });
});

describe("everything that shows or prints it answers the same", () => {
  test.each([
    ["its own logo", OWN, MAIN, OWN, "own"],
    ["the main logo", null, MAIN, MAIN, "main"],
    ["no logo", null, null, null, "none"],
  ])("%s", async (_name, own, main, expected, source) => {
    mockEntity.logo_light_ref = own;
    const c = db(main);

    // The papers, and the email signature.
    expect((await templates.resolveCfg(c, "FINAL_INVOICE", "e1", null)).cfg.logo.url).toBe(expected);
    expect(await brandLogo.entityLogo(c, mockEntity)).toBe(expected);

    // The company's page, which used to read "No logo" when the main one printed.
    const page = await dossierService.dossier(c, "e1", { tax: true });
    expect(page.printed_logo).toEqual({ source, logo: expected, main_logo: main });
    expect(page.letterhead_preview.header.logo).toBe(expected);

    // The Letterhead tab's studio.
    const studio = await entityService.letterhead(c, "e1", "en", { tax: true });
    expect(studio.preview.en.header.logo).toBe(expected);
    const drawn = JSON.stringify(studio.blocks.en);
    if (expected) expect(drawn).toContain(expected);
    else expect(drawn).not.toContain("cdn.example");
  });
});

test("the button's save is accepted: both of the record's logos emptied, nothing else asked for", () => {
  const out = entityCommon.masterUpdate.safeParse({ logo_light_ref: null, logo_dark_ref: null });
  expect(out.success).toBe(true);
  expect(out.data).toEqual({ logo_light_ref: null, logo_dark_ref: null });
});
